import { Response, Request } from 'express';
import {
  ValidationError,
  ForbiddenError,
} from '../../packages/error-handaler/index';
import {
  asyncHandler,
  sendSuccessResponse,
  handleDatabaseOperation,
} from '../../packages/error-handaler/error-middleware';
import prisma from '../../packages/libs/prisma';
import {
  verifyFirebaseIdToken,
  findOrCreateFirebaseUser,
  buildAuthResponse,
} from '../../packages/utils/helpers/auth.helper';
import { createSession } from '../../packages/utils/helpers/session.helper';
import { sendWelcomeNotification } from '../../packages/utils/helpers/notification.helper';
import { firebaseSSOSchema } from '@packages/libs/database/validators/auth.validators';
import { UserStatus } from '@prisma/client';
import logger from '../utils/logger';

/**
 * POST /auth/firebase/sso
 * Firebase SSO Login/Register (Google & Apple via Firebase)
 */
export const firebaseSSOLogin = asyncHandler(
  async (req: Request, res: Response) => {
    const validatedData = firebaseSSOSchema.safeParse(req.body);
    if (!validatedData.success) {
      throw new ValidationError(
        'Invalid Firebase token data',
        validatedData.error.issues.map(issue => issue.message)
      );
    }

    const { idToken, fullName } = validatedData.data;

    // Verify Firebase ID token (throws UnauthorizedError if invalid)
    const firebaseData = await verifyFirebaseIdToken(idToken);

    if (!firebaseData.email) {
      throw new ValidationError(
        'Email is required from Firebase authentication'
      );
    }

    const { user, isNewUser } = await findOrCreateFirebaseUser({
      ...firebaseData,
      fullName,
    });

    if (user.isDeleted) {
      throw new ForbiddenError(
        'This account has been deleted. Please contact support'
      );
    }

    if (!user.isActive || user.status !== UserStatus.ACTIVE) {
      throw new ForbiddenError(
        'Your account is not active. Please contact support'
      );
    }

    const { tokens } = await createSession(
      user.id,
      user.email,
      req.headers['user-agent'],
      req.ip,
      req.headers['platform'] as string,
      req.headers['device-info'] as string
    );

    await handleDatabaseOperation(
      () =>
        prisma.user.update({
          where: { id: user.id },
          data: { lastLoginAt: new Date(), loginCount: { increment: 1 } },
        }),
      'updating last login'
    );

    if (isNewUser) {
      // Non-blocking: a queue failure must not fail sign-in
      sendWelcomeNotification(user.id, user.profile?.fullName ?? 'there').catch(
        error =>
          logger.error('Failed to queue welcome notification', {
            userId: user.id,
            error: (error as Error).message,
          })
      );
    }

    logger.info('Firebase SSO login successful', {
      userId: user.id,
      provider: firebaseData.provider,
      isNewUser,
    });

    return sendSuccessResponse(
      res,
      { ...buildAuthResponse(user, user.profile, tokens), isNewUser },
      'Firebase SSO login successful',
      200
    );
  }
);
