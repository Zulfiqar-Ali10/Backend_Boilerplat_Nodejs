import { Response, Request } from 'express';
import bcrypt from 'bcryptjs';
import {
  ValidationError,
  ConflictError,
  UnauthorizedError,
  NotFoundError,
  BadRequestError,
  ForbiddenError,
  RateLimitError,
} from '../../packages/error-handaler/index';
import {
  asyncHandler,
  sendSuccessResponse,
  handleDatabaseOperation,
} from '../../packages/error-handaler/error-middleware';
import prisma from '../../packages/libs/prisma';
import {
  checkOtpRestriction,
  sendOtpToEmail,
  verifyOtp,
  cleanupOtp,
  hashPassword,
  assertPasswordNotReused,
  updateUserPassword,
  authProfileSelect,
  buildAuthResponse,
  generateFullNameFromEmail,
  OTP_EMAIL_TEMPLATES,
  PASSWORD_RESET_WINDOW_MS,
} from '../../packages/utils/helpers/auth.helper';
import {
  unregisterFCMToken,
  sendWelcomeNotification,
} from '../../packages/utils/helpers/notification.helper';
import {
  createSession,
  invalidateSession,
  getSessionByRefreshToken,
  updateSessionTokens,
} from '../../packages/utils/helpers/session.helper';
import {
  verifyRefreshToken,
  generateTokenPair,
  generatePasswordResetToken,
  verifyPasswordResetToken,
} from '../../packages/utils/helpers/jwt.helper';
import {
  UserRegisterSchema,
  verifyUserSchema,
  loginSchema,
  forgotPasswordSchema,
  verifyForgotPasswordSchema,
  resetPasswordSchema,
  changePasswordSchema,
  resendOtpSchema,
  refreshTokenSchema,
  logoutSchema,
} from '@packages/libs/database/validators/auth.validators';
import { UserStatus, OtpType } from '@prisma/client';
import logger from '../utils/logger';

const PASSWORD_RESET_SENT_MESSAGE =
  'If an account exists for this email, a reset code has been sent';

/**
 * Build session metadata from request headers
 */
const getSessionContext = (req: Request) =>
  [
    req.headers['user-agent'],
    req.ip,
    req.headers['platform'] as string,
    req.headers['device-info'] as string,
  ] as const;

// =================================
// REGISTRATION & VERIFICATION
// =================================

/**
 * POST /auth/user-register
 * Register with full name, email & password, then send email verification OTP
 */
export const userRegister = asyncHandler(
  async (req: Request, res: Response) => {
    const validatedData = UserRegisterSchema.safeParse(req.body);
    if (!validatedData.success) {
      throw new ValidationError(
        'Invalid registration data',
        validatedData.error.issues.map(issue => issue.message)
      );
    }

    const { fullName, email, password } = validatedData.data;

    const existingUser = await handleDatabaseOperation(
      () =>
        prisma.user.findUnique({
          where: { email },
          select: { id: true, isVerified: true, isDeleted: true },
        }),
      'checking existing user'
    );

    if (existingUser?.isDeleted) {
      throw new ConflictError(
        'This account has been deleted. Please contact support'
      );
    }

    if (existingUser?.isVerified) {
      throw new ConflictError(
        'An account with this email already exists. Please login instead'
      );
    }

    // Unverified user registering again: respect OTP cooldown before overwriting
    if (existingUser) {
      const restrictionCheck = await checkOtpRestriction(
        existingUser.id,
        OtpType.EMAIL_VERIFICATION
      );
      if (!restrictionCheck.allowed) {
        throw new RateLimitError(restrictionCheck.message);
      }
    }

    const passwordHash = await hashPassword(password);

    // Create user + profile, or refresh details of an unverified sign-up
    const user = await handleDatabaseOperation(
      () =>
        prisma.user.upsert({
          where: { email },
          update: {
            passwordHash,
            status: UserStatus.PENDING_VERIFICATION,
            profile: {
              upsert: {
                create: { fullName },
                update: { fullName },
              },
            },
          },
          create: {
            email,
            passwordHash,
            isVerified: false,
            isActive: false,
            requiresSetup: true,
            status: UserStatus.PENDING_VERIFICATION,
            profile: { create: { fullName } },
          },
          select: { id: true },
        }),
      'registering user'
    );

    const emailResponse = await sendOtpToEmail(
      user.id,
      email,
      OTP_EMAIL_TEMPLATES[OtpType.EMAIL_VERIFICATION],
      OtpType.EMAIL_VERIFICATION
    );

    logger.info('User registered', { userId: user.id, email });

    return sendSuccessResponse(
      res,
      { userId: user.id, email },
      emailResponse.message,
      201
    );
  }
);

/**
 * POST /auth/user-verify
 * Verify email with 6-digit OTP and log the user in
 */
export const verifyUserRegistration = asyncHandler(
  async (req: Request, res: Response) => {
    const validatedData = verifyUserSchema.safeParse(req.body);
    if (!validatedData.success) {
      throw new ValidationError(
        'Invalid verification data',
        validatedData.error.issues.map(issue => issue.message)
      );
    }

    const { email, otp } = validatedData.data;

    const user = await handleDatabaseOperation(
      () =>
        prisma.user.findUnique({
          where: { email },
          select: { id: true, isVerified: true, isDeleted: true },
        }),
      'finding user'
    );

    if (!user || user.isDeleted) {
      throw new NotFoundError('User not found');
    }

    if (user.isVerified) {
      throw new BadRequestError('Email is already verified. Please login');
    }

    const otpResult = await verifyOtp(user.id, otp, OtpType.EMAIL_VERIFICATION);
    if (!otpResult.valid) {
      throw new BadRequestError(otpResult.message);
    }

    const verifiedUser = await handleDatabaseOperation(
      () =>
        prisma.user.update({
          where: { id: user.id },
          data: {
            isVerified: true,
            emailVerifiedAt: new Date(),
            isActive: true,
            status: UserStatus.ACTIVE,
            lastLoginAt: new Date(),
            loginCount: { increment: 1 },
          },
          include: { profile: { select: authProfileSelect } },
        }),
      'updating user verification status'
    );

    // Accounts created before profiles were added at sign-up
    const profile =
      verifiedUser.profile ??
      (await handleDatabaseOperation(
        () =>
          prisma.userProfile.create({
            data: {
              userId: user.id,
              fullName: generateFullNameFromEmail(email),
            },
            select: authProfileSelect,
          }),
        'creating default profile'
      ));

    await cleanupOtp(user.id, OtpType.EMAIL_VERIFICATION);

    // Non-blocking: a queue failure must not fail verification
    sendWelcomeNotification(user.id, profile.fullName).catch(error =>
      logger.error('Failed to queue welcome notification', {
        userId: user.id,
        error: (error as Error).message,
      })
    );

    const { tokens } = await createSession(
      user.id,
      email,
      ...getSessionContext(req)
    );

    logger.info('User verified and logged in', { userId: user.id, email });

    return sendSuccessResponse(
      res,
      buildAuthResponse(verifiedUser, profile, tokens),
      'Email verified successfully',
      200
    );
  }
);

/**
 * POST /auth/resend-otp
 * Resend email verification or password reset OTP
 */
export const resendVerificationOtp = asyncHandler(
  async (req: Request, res: Response) => {
    const validatedData = resendOtpSchema.safeParse(req.body);
    if (!validatedData.success) {
      throw new ValidationError(
        'Invalid request data',
        validatedData.error.issues.map(issue => issue.message)
      );
    }

    const { email, type } = validatedData.data;

    const user = await handleDatabaseOperation(
      () =>
        prisma.user.findUnique({
          where: { email },
          select: { id: true, isVerified: true, isDeleted: true },
        }),
      'finding user'
    );

    if (type === OtpType.PASSWORD_RESET) {
      // Never reveal whether an email is registered
      if (!user || user.isDeleted) {
        return sendSuccessResponse(res, null, PASSWORD_RESET_SENT_MESSAGE, 200);
      }
    } else {
      if (!user || user.isDeleted) {
        throw new NotFoundError('User not found');
      }
      if (user.isVerified) {
        throw new BadRequestError('Email is already verified. Please login');
      }
    }

    const restrictionCheck = await checkOtpRestriction(user.id, type);
    if (!restrictionCheck.allowed) {
      throw new RateLimitError(restrictionCheck.message);
    }

    const emailResponse = await sendOtpToEmail(
      user.id,
      email,
      OTP_EMAIL_TEMPLATES[type],
      type
    );

    logger.info('OTP resent', { userId: user.id, type });

    return sendSuccessResponse(res, null, emailResponse.message, 200);
  }
);

// =================================
// LOGIN & SESSION
// =================================

/**
 * POST /auth/user-login
 * Login with email & password
 */
export const userLogin = asyncHandler(async (req: Request, res: Response) => {
  const validatedData = loginSchema.safeParse(req.body);
  if (!validatedData.success) {
    throw new ValidationError(
      'Invalid login data',
      validatedData.error.issues.map(issue => issue.message)
    );
  }

  const { email, password } = validatedData.data;

  const user = await handleDatabaseOperation(
    () =>
      prisma.user.findUnique({
        where: { email },
        include: { profile: { select: authProfileSelect } },
      }),
    'finding user'
  );

  if (!user || user.isDeleted) {
    throw new UnauthorizedError('Invalid email or password');
  }

  if (!user.passwordHash) {
    throw new UnauthorizedError(
      'This account uses Google or Apple sign-in. Please continue with your social account'
    );
  }

  const isPasswordValid = await bcrypt.compare(password, user.passwordHash);
  if (!isPasswordValid) {
    throw new UnauthorizedError('Invalid email or password');
  }

  // Unverified: send a fresh code so the app can open the Verify Email screen
  if (!user.isVerified) {
    const restrictionCheck = await checkOtpRestriction(
      user.id,
      OtpType.EMAIL_VERIFICATION
    );
    if (restrictionCheck.allowed) {
      await sendOtpToEmail(
        user.id,
        email,
        OTP_EMAIL_TEMPLATES[OtpType.EMAIL_VERIFICATION],
        OtpType.EMAIL_VERIFICATION
      ).catch(error =>
        logger.error('Failed to send verification OTP on login', {
          userId: user.id,
          error: (error as Error).message,
        })
      );
    }

    throw new ForbiddenError('Please verify your email to continue', {
      requiresEmailVerification: true,
      email,
    });
  }

  if (!user.isActive || user.status !== UserStatus.ACTIVE) {
    throw new ForbiddenError(
      'Your account is not active. Please contact support'
    );
  }

  const { tokens } = await createSession(
    user.id,
    email,
    ...getSessionContext(req)
  );

  await handleDatabaseOperation(
    () =>
      prisma.user.update({
        where: { id: user.id },
        data: { lastLoginAt: new Date(), loginCount: { increment: 1 } },
      }),
    'updating last login'
  );

  logger.info('User logged in', { userId: user.id, email });

  return sendSuccessResponse(
    res,
    buildAuthResponse(user, user.profile, tokens),
    'Login successful',
    200
  );
});

/**
 * POST /auth/logout
 * Invalidate current session and optionally remove FCM token
 */
export const userLogout = asyncHandler(async (req: Request, res: Response) => {
  const validatedData = logoutSchema.safeParse(req.body ?? {});
  if (!validatedData.success) {
    throw new ValidationError(
      'Invalid request data',
      validatedData.error.issues.map(issue => issue.message)
    );
  }

  const { fcmToken } = validatedData.data;
  const sessionId = req.sessionId;

  if (!sessionId) {
    throw new UnauthorizedError('Session not found in token');
  }

  await invalidateSession(sessionId);

  if (fcmToken && req.user?.id) {
    try {
      await unregisterFCMToken(req.user.id, fcmToken);
    } catch (error) {
      // Don't fail logout if FCM token removal fails
      logger.error('Failed to remove FCM token on logout', {
        userId: req.user.id,
        error: (error as Error).message,
      });
    }
  }

  logger.info('User logged out', { userId: req.user?.id, sessionId });

  return sendSuccessResponse(res, null, 'Logout successful', 200);
});

/**
 * POST /auth/refresh-token
 * Rotate access & refresh tokens for the current session
 */
export const refreshToken = asyncHandler(
  async (req: Request, res: Response) => {
    const validatedData = refreshTokenSchema.safeParse(req.body);
    if (!validatedData.success) {
      throw new ValidationError(
        'Invalid request data',
        validatedData.error.issues.map(issue => issue.message)
      );
    }

    const { refreshToken: token } = validatedData.data;

    const payload = verifyRefreshToken(token);

    const session = await getSessionByRefreshToken(token);
    if (!session || session.id !== payload.sessionId) {
      throw new UnauthorizedError('Invalid refresh token');
    }

    const user = await handleDatabaseOperation(
      () =>
        prisma.user.findUnique({
          where: { id: session.userId },
          select: { id: true, email: true, status: true, isDeleted: true },
        }),
      'finding user for token refresh'
    );

    if (!user || user.isDeleted || user.status !== UserStatus.ACTIVE) {
      await invalidateSession(session.id);
      throw new UnauthorizedError('Account is not active');
    }

    const newTokens = generateTokenPair(user.id, user.email, session.id);
    await updateSessionTokens(session.id, newTokens);

    logger.info('Token refreshed', { userId: user.id });

    return sendSuccessResponse(
      res,
      {
        accessToken: newTokens.accessToken,
        refreshToken: newTokens.refreshToken,
        accessTokenExpiresAt: newTokens.accessTokenExpiresAt,
        refreshTokenExpiresAt: newTokens.refreshTokenExpiresAt,
      },
      'Token refreshed successfully',
      200
    );
  }
);

// =================================
// PASSWORD RESET & CHANGE
// =================================

/**
 * POST /auth/forgot-password
 * Send password reset OTP to email
 */
export const forgotPassword = asyncHandler(
  async (req: Request, res: Response) => {
    const validatedData = forgotPasswordSchema.safeParse(req.body);
    if (!validatedData.success) {
      throw new ValidationError(
        'Invalid request data',
        validatedData.error.issues.map(issue => issue.message)
      );
    }

    const { email } = validatedData.data;

    const user = await handleDatabaseOperation(
      () =>
        prisma.user.findUnique({
          where: { email },
          select: { id: true, isDeleted: true },
        }),
      'finding user'
    );

    // Never reveal whether an email is registered
    if (!user || user.isDeleted) {
      return sendSuccessResponse(res, null, PASSWORD_RESET_SENT_MESSAGE, 200);
    }

    const restrictionCheck = await checkOtpRestriction(
      user.id,
      OtpType.PASSWORD_RESET
    );
    if (!restrictionCheck.allowed) {
      throw new RateLimitError(restrictionCheck.message);
    }

    await sendOtpToEmail(
      user.id,
      email,
      OTP_EMAIL_TEMPLATES[OtpType.PASSWORD_RESET],
      OtpType.PASSWORD_RESET
    );

    logger.info('Password reset OTP sent', { userId: user.id });

    return sendSuccessResponse(res, null, PASSWORD_RESET_SENT_MESSAGE, 200);
  }
);

/**
 * POST /auth/verify-forgot-password-otp
 * Verify password reset OTP and issue a short-lived reset token
 */
export const verifyForgotPasswordOtp = asyncHandler(
  async (req: Request, res: Response) => {
    const validatedData = verifyForgotPasswordSchema.safeParse(req.body);
    if (!validatedData.success) {
      throw new ValidationError(
        'Invalid request data',
        validatedData.error.issues.map(issue => issue.message)
      );
    }

    const { email, otp } = validatedData.data;

    const user = await handleDatabaseOperation(
      () =>
        prisma.user.findUnique({
          where: { email },
          select: { id: true, isDeleted: true },
        }),
      'finding user'
    );

    if (!user || user.isDeleted) {
      throw new BadRequestError('Invalid or expired code');
    }

    const otpResult = await verifyOtp(user.id, otp, OtpType.PASSWORD_RESET);
    if (!otpResult.valid) {
      throw new BadRequestError(otpResult.message);
    }

    const resetToken = generatePasswordResetToken(user.id, email);

    logger.info('Password reset OTP verified', { userId: user.id });

    return sendSuccessResponse(
      res,
      { resetToken, expiresInSeconds: PASSWORD_RESET_WINDOW_MS / 1000 },
      'OTP verified successfully',
      200
    );
  }
);

/**
 * POST /auth/reset-password
 * Set a new password using the reset token (logs out all devices)
 */
export const resetPassword = asyncHandler(
  async (req: Request, res: Response) => {
    const validatedData = resetPasswordSchema.safeParse(req.body);
    if (!validatedData.success) {
      throw new ValidationError(
        'Invalid request data',
        validatedData.error.issues.map(issue => issue.message)
      );
    }

    const { resetToken, newPassword } = validatedData.data;

    const payload = verifyPasswordResetToken(resetToken);

    const user = await handleDatabaseOperation(
      () =>
        prisma.user.findUnique({
          where: { id: payload.userId },
          select: {
            id: true,
            email: true,
            passwordHash: true,
            isDeleted: true,
          },
        }),
      'finding user'
    );

    if (!user || user.isDeleted || user.email !== payload.email) {
      throw new UnauthorizedError('Invalid reset token');
    }

    // Verified OTP row makes the reset token single-use (deleted after reset)
    const verifiedOtp = await handleDatabaseOperation(
      () =>
        prisma.otpVerification.findFirst({
          where: {
            userId: user.id,
            type: OtpType.PASSWORD_RESET,
            isVerified: true,
          },
          orderBy: { verifiedAt: 'desc' },
          select: { verifiedAt: true },
        }),
      'finding verified reset OTP'
    );

    if (
      !verifiedOtp?.verifiedAt ||
      verifiedOtp.verifiedAt.getTime() < Date.now() - PASSWORD_RESET_WINDOW_MS
    ) {
      throw new UnauthorizedError(
        'Reset session expired. Please request a new code'
      );
    }

    await assertPasswordNotReused(user.id, newPassword, user.passwordHash);
    await updateUserPassword(user.id, newPassword, user.passwordHash);
    await cleanupOtp(user.id, OtpType.PASSWORD_RESET);

    logger.info('Password reset successful', { userId: user.id });

    return sendSuccessResponse(
      res,
      null,
      'Your password has been reset successfully. You can now log in using your new password',
      200
    );
  }
);

/**
 * POST /auth/change-password
 * Change password for the logged-in user (other devices are logged out)
 */
export const changePassword = asyncHandler(
  async (req: Request, res: Response) => {
    const currentUserId = req.user?.id;
    if (!currentUserId) {
      throw new UnauthorizedError('User not authenticated');
    }

    const validatedData = changePasswordSchema.safeParse(req.body);
    if (!validatedData.success) {
      throw new ValidationError(
        'Invalid request data',
        validatedData.error.issues.map(issue => issue.message)
      );
    }

    const { currentPassword, newPassword } = validatedData.data;

    const user = await handleDatabaseOperation(
      () =>
        prisma.user.findUnique({
          where: { id: currentUserId },
          select: { id: true, passwordHash: true },
        }),
      'finding user'
    );

    if (!user) {
      throw new NotFoundError('User not found');
    }

    if (!user.passwordHash) {
      throw new BadRequestError(
        'Your account uses Google or Apple sign-in. Use Forgot Password to set a password'
      );
    }

    const isPasswordValid = await bcrypt.compare(
      currentPassword,
      user.passwordHash
    );
    if (!isPasswordValid) {
      throw new ValidationError('Current password is incorrect');
    }

    await assertPasswordNotReused(user.id, newPassword, user.passwordHash);
    await updateUserPassword(
      user.id,
      newPassword,
      user.passwordHash,
      req.sessionId
    );

    logger.info('Password changed', { userId: user.id });

    return sendSuccessResponse(res, null, 'Password changed successfully', 200);
  }
);
