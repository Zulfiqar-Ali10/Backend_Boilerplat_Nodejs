import crypto from 'crypto';
import bcrypt from 'bcryptjs';
import {
  firebaseAuth,
  isFirebaseConfigured,
} from '../../../src/config/firebase';
import {
  ValidationError,
  UnauthorizedError,
  ServiceUnavailableError,
} from '../../../packages/error-handaler';
import prisma from '../../../packages/libs/prisma';
import { AuthProvider, OtpType, Prisma, UserStatus } from '@prisma/client';
import logger from '../../../src/utils/logger';
import { sendEmail } from '../email-templates';
import { TokenPair } from './jwt.helper';

// Email template used for each OTP type
export const OTP_EMAIL_TEMPLATES: Record<OtpType, string> = {
  [OtpType.EMAIL_VERIFICATION]: 'verifyEmailOtpTemplate',
  [OtpType.PASSWORD_RESET]: 'forgotPasswordOtpTemplate',
};

// How long a verified reset OTP can be used to set a new password
export const PASSWORD_RESET_WINDOW_MS = 10 * 60 * 1000;

// =================================
// OTP FUNCTIONS (Updated for new schema)
// =================================

/**
 * Check OTP restriction for a user
 * Checks cooldown and lockout status
 */
export const checkOtpRestriction = async (
  userId: string,
  type: OtpType
): Promise<{ allowed: boolean; message?: string }> => {
  try {
    const otpVerification = await prisma.otpVerification.findFirst({
      where: { userId, type },
      orderBy: { createdAt: 'desc' },
    });

    if (!otpVerification) {
      return { allowed: true };
    }

    // Check cooldown
    if (otpVerification.otpCooldown) {
      const cooldownTime = new Date(otpVerification.otpCooldown);
      const currentTime = new Date();

      if (currentTime < cooldownTime) {
        const remainingTime = Math.ceil(
          (cooldownTime.getTime() - currentTime.getTime()) / 1000
        );
        return {
          allowed: false,
          message: `Please wait ${remainingTime} seconds before requesting a new OTP`,
        };
      }
    }

    // Check lockout
    if (otpVerification.otpLockedUntil) {
      const lockedUntil = new Date(otpVerification.otpLockedUntil);
      const currentTime = new Date();

      if (currentTime < lockedUntil) {
        const remainingLockTime = Math.ceil(
          (lockedUntil.getTime() - currentTime.getTime()) / 60000
        );
        return {
          allowed: false,
          message: `Account is locked due to too many failed attempts. Try again in ${remainingLockTime} minutes`,
        };
      }
    }

    return { allowed: true };
  } catch (error) {
    logger.error('Error checking OTP restriction:', error);
    throw new Error('Failed to check OTP restriction', { cause: error });
  }
};

/**
 * Generate and send OTP to email
 * Stores hashed OTP in database
 */
export const sendOtpToEmail = async (
  userId: string,
  email: string,
  templateName: string,
  type: OtpType
): Promise<{ success: boolean; message: string }> => {
  try {
    // Generate 6-digit OTP
    const otp = crypto.randomInt(100000, 999999).toString();
    const otpHash = await bcrypt.hash(otp, 10);
    const expiresAt = new Date(Date.now() + 5 * 60 * 1000); // 5 minutes
    const otpCooldown = new Date(Date.now() + 60 * 1000); // 1 minute

    // Delete old OTPs of same type for this user
    await prisma.otpVerification.deleteMany({
      where: { userId, type },
    });

    // Create new OTP record with hashed OTP
    await prisma.otpVerification.create({
      data: {
        userId,
        otpHash,
        type,
        expiresAt,
        attemptCount: 0,
        maxAttempts: 5,
        otpCooldown,
        isVerified: false,
      },
    });

    // Send OTP email
    const appName = process.env.APP_NAME || 'App';
    const subject =
      type === OtpType.PASSWORD_RESET
        ? `Reset your ${appName} password`
        : `Verify your ${appName} email`;

    await sendEmail(
      email,
      subject,
      `Your ${appName} code is ${otp}. It expires in 5 minutes. Please do not share it with anyone.`,
      templateName,
      {
        otp,
        expiresAt: expiresAt.toISOString(),
        email,
      }
    );

    logger.info(`OTP sent to email: ${email} for userId: ${userId}`);
    return {
      success: true,
      message: 'OTP sent successfully to your email',
    };
  } catch (error) {
    logger.error('Error sending OTP:', error);
    const errorMessage = error instanceof Error ? error.message : String(error);
    throw new ValidationError('Failed to send OTP', {
      details: { error: errorMessage },
    });
  }
};

/**
 * Verify OTP for a user
 * Uses bcrypt to compare hashed OTP
 */
export const verifyOtp = async (
  userId: string,
  otp: string,
  type: OtpType
): Promise<{ valid: boolean; message: string }> => {
  try {
    const otpVerification = await prisma.otpVerification.findFirst({
      where: { userId, type, isVerified: false },
      orderBy: { createdAt: 'desc' },
    });

    if (!otpVerification) {
      return {
        valid: false,
        message: 'No OTP found. Please request a new one',
      };
    }

    // Check if OTP is expired
    if (otpVerification.expiresAt < new Date()) {
      await prisma.otpVerification.delete({
        where: { id: otpVerification.id },
      });
      return {
        valid: false,
        message: 'OTP has expired. Please request a new one',
      };
    }

    // Check if locked due to too many attempts
    if (
      otpVerification.otpLockedUntil &&
      otpVerification.otpLockedUntil > new Date()
    ) {
      const remainingTime = Math.ceil(
        (otpVerification.otpLockedUntil.getTime() - Date.now()) / 60000
      );
      return {
        valid: false,
        message: `Too many failed attempts. Try again in ${remainingTime} minutes`,
      };
    }

    // Verify OTP using bcrypt
    const isValid = await bcrypt.compare(otp, otpVerification.otpHash);

    if (!isValid) {
      const newAttemptCount = otpVerification.attemptCount + 1;

      // Lock if max attempts exceeded
      if (newAttemptCount >= otpVerification.maxAttempts) {
        await prisma.otpVerification.update({
          where: { id: otpVerification.id },
          data: {
            attemptCount: newAttemptCount,
            otpLockedUntil: new Date(Date.now() + 15 * 60 * 1000), // 15 minutes lockout
          },
        });
        return {
          valid: false,
          message: 'Too many failed attempts. Account locked for 15 minutes',
        };
      }

      // Increment attempt count
      await prisma.otpVerification.update({
        where: { id: otpVerification.id },
        data: { attemptCount: newAttemptCount },
      });

      const remainingAttempts = otpVerification.maxAttempts - newAttemptCount;
      return {
        valid: false,
        message: `Invalid OTP. ${remainingAttempts} attempts remaining`,
      };
    }

    // Mark OTP as verified
    await prisma.otpVerification.update({
      where: { id: otpVerification.id },
      data: {
        isVerified: true,
        verifiedAt: new Date(),
      },
    });

    logger.info(`OTP verified successfully for userId: ${userId}`);
    return { valid: true, message: 'OTP verified successfully' };
  } catch (error) {
    logger.error('Error verifying OTP:', error);
    const errorMessage = error instanceof Error ? error.message : String(error);
    throw new ValidationError('Failed to verify OTP', {
      details: { error: errorMessage },
    });
  }
};

/**
 * Cleanup verified OTP after use
 */
export const cleanupOtp = async (
  userId: string,
  type: OtpType
): Promise<void> => {
  try {
    await prisma.otpVerification.deleteMany({
      where: { userId, type, isVerified: true },
    });
    logger.info(`OTP cleaned up for userId: ${userId}, type: ${type}`);
  } catch (error) {
    logger.error('Error cleaning up OTP:', error);
  }
};

// =================================
// FIREBASE SSO FUNCTIONS
// =================================

type SsoProvider = 'GOOGLE' | 'APPLE' | 'FIREBASE';

// Firebase sign_in_provider -> AuthProvider (anything else is stored as FIREBASE)
const FIREBASE_PROVIDER_MAP: Record<string, SsoProvider> = {
  'google.com': AuthProvider.GOOGLE,
  'apple.com': AuthProvider.APPLE,
};

/**
 * Verify Firebase ID token and extract user data
 * Used by POST /auth/firebase/sso for Google & Apple sign-in
 */
export const verifyFirebaseIdToken = async (idToken: string) => {
  if (!isFirebaseConfigured()) {
    throw new ServiceUnavailableError('Social sign-in is not configured');
  }

  let decodedToken;
  try {
    decodedToken = await firebaseAuth().verifyIdToken(idToken);
  } catch (error) {
    logger.error('Error verifying Firebase ID token:', error);
    throw new UnauthorizedError('Invalid Firebase ID token');
  }

  const { uid, email, email_verified, name, picture, firebase } = decodedToken;
  const provider =
    FIREBASE_PROVIDER_MAP[firebase?.sign_in_provider] ?? AuthProvider.FIREBASE;

  return {
    uid,
    email: email?.toLowerCase() || '',
    emailVerified: email_verified === true,
    name: name || '',
    picture: picture || null,
    provider,
  };
};

/**
 * Find or create user with Firebase SSO
 * - Existing social login -> returns user
 * - Existing email account -> links provider (requires provider-verified email)
 * - New email -> creates verified user + profile
 */
export const findOrCreateFirebaseUser = async (firebaseData: {
  uid: string;
  email: string;
  emailVerified: boolean;
  name: string;
  picture: string | null;
  provider: SsoProvider;
  fullName?: string;
}) => {
  const { uid, email, emailVerified, name, picture, provider, fullName } =
    firebaseData;

  // Check if social auth exists
  const socialAuth = await prisma.socialAuth.findUnique({
    where: {
      provider_providerId: {
        provider,
        providerId: uid,
      },
    },
    include: {
      user: {
        include: { profile: { select: authProfileSelect } },
      },
    },
  });

  if (socialAuth) {
    logger.info(`Existing SSO user logged in: ${email}`);
    return { user: socialAuth.user, isNewUser: false };
  }

  // Linking to an existing account is only safe when the provider verified the email
  if (!emailVerified) {
    throw new UnauthorizedError(
      'Your email is not verified with this provider'
    );
  }

  const resolvedFullName = fullName || name || generateFullNameFromEmail(email);

  // Check if user with email exists (link SSO to existing account)
  const existingUser = await prisma.user.findUnique({
    where: { email },
    select: { id: true, isVerified: true },
  });

  if (existingUser) {
    const linkedUser = await prisma.$transaction(async tx => {
      await tx.socialAuth.create({
        data: { userId: existingUser.id, provider, providerId: uid, email },
      });

      // Provider verified the email, so a pending email sign-up can be activated
      if (!existingUser.isVerified) {
        await tx.otpVerification.deleteMany({
          where: {
            userId: existingUser.id,
            type: OtpType.EMAIL_VERIFICATION,
          },
        });
      }

      return tx.user.update({
        where: { id: existingUser.id },
        data: existingUser.isVerified
          ? {}
          : {
              isVerified: true,
              emailVerifiedAt: new Date(),
              isActive: true,
              status: UserStatus.ACTIVE,
            },
        include: { profile: { select: authProfileSelect } },
      });
    });

    // Older accounts may not have a profile yet
    if (!linkedUser.profile) {
      linkedUser.profile = await prisma.userProfile.create({
        data: { userId: linkedUser.id, fullName: resolvedFullName },
        select: authProfileSelect,
      });
    }

    logger.info(`SSO ${provider} linked to existing user: ${email}`);
    return { user: linkedUser, isNewUser: false };
  }

  // Create new user with SSO
  const newUser = await prisma.user.create({
    data: {
      email,
      passwordHash: null, // SSO users don't have a password
      isVerified: true,
      emailVerifiedAt: new Date(),
      isActive: true,
      requiresSetup: true,
      status: UserStatus.ACTIVE,
      socialAuths: {
        create: { provider, providerId: uid, email },
      },
      profile: {
        create: {
          fullName: resolvedFullName,
          avatarUrl: picture,
        },
      },
    },
    include: { profile: { select: authProfileSelect } },
  });

  logger.info(`New SSO user created: ${email}, provider: ${provider}`);
  return { user: newUser, isNewUser: true };
};

// =================================
// PASSWORD FUNCTIONS
// =================================

const BCRYPT_ROUNDS = 12;
const PASSWORD_HISTORY_LIMIT = 5; // Current password + last 5 cannot be reused

export const hashPassword = (password: string): Promise<string> =>
  bcrypt.hash(password, BCRYPT_ROUNDS);

/**
 * Throw if the new password matches the current password or any recent one
 * ("Choose a secure password that you have not used before")
 */
export const assertPasswordNotReused = async (
  userId: string,
  newPassword: string,
  currentPasswordHash: string | null
): Promise<void> => {
  const history = await prisma.passwordHistory.findMany({
    where: { userId },
    orderBy: { createdAt: 'desc' },
    take: PASSWORD_HISTORY_LIMIT,
    select: { passwordHash: true },
  });

  const previousHashes = [
    ...(currentPasswordHash ? [currentPasswordHash] : []),
    ...history.map(entry => entry.passwordHash),
  ];

  for (const hash of previousHashes) {
    if (await bcrypt.compare(newPassword, hash)) {
      throw new ValidationError(
        'You have used this password before. Please choose a new one'
      );
    }
  }
};

/**
 * Set a new password, archive the old one, and revoke sessions
 * @param keepSessionId - Session to keep signed in (change password); omit to log out everywhere
 */
export const updateUserPassword = async (
  userId: string,
  newPassword: string,
  currentPasswordHash: string | null,
  keepSessionId?: string
): Promise<void> => {
  const passwordHash = await hashPassword(newPassword);

  await prisma.$transaction(async tx => {
    await tx.user.update({
      where: { id: userId },
      data: { passwordHash, passwordChangedAt: new Date() },
    });

    if (currentPasswordHash) {
      await tx.passwordHistory.create({
        data: { userId, passwordHash: currentPasswordHash },
      });

      // Keep only the most recent entries
      const stale = await tx.passwordHistory.findMany({
        where: { userId },
        orderBy: { createdAt: 'desc' },
        skip: PASSWORD_HISTORY_LIMIT,
        select: { id: true },
      });
      if (stale.length > 0) {
        await tx.passwordHistory.deleteMany({
          where: { id: { in: stale.map(entry => entry.id) } },
        });
      }
    }

    await tx.session.deleteMany({
      where: {
        userId,
        ...(keepSessionId && { id: { not: keepSessionId } }),
      },
    });
  });
};

// =================================
// RESPONSE HELPERS
// =================================

// Profile fields returned with every auth response (login, verify, SSO)
export const authProfileSelect = {
  id: true,
  fullName: true,
  firstName: true,
  lastName: true,
  avatarUrl: true,
} satisfies Prisma.UserProfileSelect;

type AuthProfile = Prisma.UserProfileGetPayload<{
  select: typeof authProfileSelect;
}>;

/**
 * Build the standard auth payload returned to the apps (login, verify, SSO)
 */
export const buildAuthResponse = (
  user: {
    id: string;
    email: string;
    isVerified: boolean;
    role: string;
    requiresSetup: boolean;
    passwordHash?: string | null;
  },
  profile: AuthProfile | null,
  tokens: TokenPair
) => ({
  accessToken: tokens.accessToken,
  refreshToken: tokens.refreshToken,
  accessTokenExpiresAt: tokens.accessTokenExpiresAt,
  refreshTokenExpiresAt: tokens.refreshTokenExpiresAt,
  user: {
    id: user.id,
    email: user.email,
    isVerified: user.isVerified,
    role: user.role,
    hasPassword: Boolean(user.passwordHash),
    requiresProfileSetup: user.requiresSetup,
  },
  profile,
});

// =================================
// UTILITY FUNCTIONS
// =================================

/**
 * Generate full name from email
 * Example: john.doe@example.com → John Doe
 */
export const generateFullNameFromEmail = (email: string): string => {
  const fullName = email
    .split('@')[0]
    .replace(/[._-]/g, ' ')
    .split(' ')
    .filter(part => part.length > 0)
    .map(part => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ');

  return fullName.length >= 2 ? fullName : 'User';
};
