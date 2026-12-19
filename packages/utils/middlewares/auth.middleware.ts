import { Request, Response, NextFunction } from 'express';
import {
  UnauthorizedError,
  InvalidTokenError,
  ForbiddenError,
  RateLimitError,
} from '../../error-handaler/index';
import {
  verifyAccessToken,
  extractTokenFromHeader,
  isTokenNearExpiry,
} from '../helpers/jwt.helper';
import { validateSession } from '../helpers/session.helper';
import { handleDatabaseOperation } from '../../error-handaler/error-middleware';
import prisma from '../../libs/prisma';
import { UserStatus, UserRole } from '@prisma/client';

// Extend Express Request type to include user and session data
declare module 'express' {
  interface Request {
    user?: {
      id: string;
      email: string;
      isVerified: boolean;
      isActive: boolean;
      requiresSetup: boolean;
      status: string;
      role: string;
    };
    sessionId?: string;
    rawBody?: Buffer; // Set for Stripe webhooks (signature verification)
    tokenPayload?: {
      userId: string;
      email: string;
      sessionId: string;
      type: string;
    };
  }
}

/**
 * Verify the bearer token, its session and the user, then attach them to req.
 * Throws on any failure.
 */
const resolveAuthenticatedUser = async (
  req: Request,
  res: Response
): Promise<void> => {
  // Extract token from Authorization header
  const token = extractTokenFromHeader(req.headers.authorization);

  // Verify the access token
  const tokenPayload = verifyAccessToken(token);

  // Validate the session exists and is active (logout / password change remove it)
  const session = await validateSession(tokenPayload.sessionId);

  // Verify the token in the session matches (old tokens stop working after refresh)
  if (session.token !== token) {
    throw new InvalidTokenError('Token session mismatch');
  }

  // Get fresh user data from database
  const user = await handleDatabaseOperation(
    () =>
      prisma.user.findUnique({
        where: { id: tokenPayload.userId },
        select: {
          id: true,
          email: true,
          isVerified: true,
          isActive: true,
          isDeleted: true,
          requiresSetup: true,
          status: true,
          role: true,
        },
      }),
    'fetching user for authentication'
  );

  if (!user || user.isDeleted) {
    throw new UnauthorizedError('User not found');
  }

  if (user.status !== UserStatus.ACTIVE) {
    throw new ForbiddenError('Account is not active');
  }

  // Attach user and session data to request
  req.user = {
    id: user.id,
    email: user.email,
    isVerified: user.isVerified,
    isActive: user.isActive,
    requiresSetup: user.requiresSetup,
    status: user.status,
    role: user.role,
  };
  req.sessionId = session.id;
  req.tokenPayload = tokenPayload;

  // Add token expiry warning header if token is near expiry
  if (isTokenNearExpiry(new Date(session.expiresAt))) {
    res.setHeader('X-Token-Expires-Soon', 'true');
  }
};

/**
 * Middleware to authenticate requests using JWT access tokens
 */
export const authenticateToken = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    await resolveAuthenticatedUser(req, res);
    next();
  } catch (error) {
    next(error);
  }
};

/**
 * Middleware to optionally authenticate requests
 * With a valid token req.user is set; with no token or an invalid one the
 * request continues as a guest (req.user is undefined).
 */
export const optionalAuthenticate = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  if (!req.headers.authorization) {
    return next();
  }

  try {
    await resolveAuthenticatedUser(req, res);
  } catch {
    req.user = undefined;
    req.sessionId = undefined;
    req.tokenPayload = undefined;
  }

  next();
};

/**
 * Middleware to check if user has specific status
 */
export const requireStatus = (requiredStatus: string | string[]) => {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      throw new UnauthorizedError('Authentication required');
    }

    const allowedStatuses = Array.isArray(requiredStatus)
      ? requiredStatus
      : [requiredStatus];

    if (!allowedStatuses.includes(req.user.status)) {
      throw new ForbiddenError(
        `Access denied. Required status: ${allowedStatuses.join(' or ')}`
      );
    }

    next();
  };
};

/**
 * Middleware to check if user owns the resource
 */
export const requireResourceOwnership = (userIdParam: string = 'userId') => {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      throw new UnauthorizedError('Authentication required');
    }

    const resourceUserId = req.params[userIdParam];

    if (!resourceUserId) {
      throw new UnauthorizedError('Resource user ID not found');
    }

    if (req.user.id !== resourceUserId) {
      throw new ForbiddenError(
        'Access denied. You can only access your own resources.'
      );
    }

    next();
  };
};

/**
 * Middleware for admin-only routes (ADMIN or SUPER_ADMIN)
 * For other roles use requireRole(...)
 */
export const requireAdmin = (
  req: Request,
  res: Response,
  next: NextFunction
): void => {
  if (!req.user) {
    throw new UnauthorizedError('Authentication required');
  }

  // Check if user has admin or super admin role
  const userRole = req.user.role as UserRole;
  if (userRole !== UserRole.ADMIN && userRole !== UserRole.SUPER_ADMIN) {
    throw new ForbiddenError('Admin access required');
  }

  next();
};

/**
 * Middleware to allow only the given roles
 * Usage: router.get('/x', authenticateToken, requireRole(UserRole.ADMIN), handler)
 */
export const requireRole = (...roles: UserRole[]) => {
  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      throw new UnauthorizedError('Authentication required');
    }

    if (!roles.includes(req.user.role as UserRole)) {
      throw new ForbiddenError('You do not have access to this resource');
    }

    next();
  };
};

/**
 * Per-user rate limiting for sensitive operations (in-memory, per instance)
 */
export const rateLimitByUser = (maxAttempts: number, windowMs: number) => {
  const userAttempts = new Map<string, { count: number; resetTime: number }>();

  return (req: Request, res: Response, next: NextFunction): void => {
    if (!req.user) {
      throw new UnauthorizedError('Authentication required');
    }

    const userId = req.user.id;
    const now = Date.now();
    const userAttempt = userAttempts.get(userId);

    if (!userAttempt || now > userAttempt.resetTime) {
      // First attempt or window has reset
      userAttempts.set(userId, { count: 1, resetTime: now + windowMs });
      return next();
    }

    if (userAttempt.count >= maxAttempts) {
      throw new RateLimitError(
        `Too many attempts. Try again after ${new Date(userAttempt.resetTime).toISOString()}`
      );
    }

    // Increment attempt count
    userAttempt.count++;
    next();
  };
};
