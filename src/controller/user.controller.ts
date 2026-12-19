import { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import {
  ValidationError,
  NotFoundError,
  UnauthorizedError,
} from '../../packages/error-handaler/index';
import {
  asyncHandler,
  sendSuccessResponse,
  handleDatabaseOperation,
} from '../../packages/error-handaler/error-middleware';
import prisma from '../../packages/libs/prisma';
import {
  updateProfileSchema,
  deleteAccountSchema,
} from '../../packages/libs/database/validators/user.validators';
import {
  uploadFile,
  deleteFiles,
  UploadOptions,
} from '../../packages/utils/helpers/s3.helper';
import { myProfileSelect } from '../../packages/utils/helpers/user.helper';
import { Prisma, UserStatus } from '@prisma/client';
import logger from '../utils/logger';

// =================================
// HELPER FUNCTIONS
// =================================

// Profile photo: 800x800 square crop, WebP (file type/size checked by multer)
const AVATAR_UPLOAD: UploadOptions = {
  folder: 'profile-photos',
  resizeImage: { width: 800, height: 800, fit: 'cover' },
};

/**
 * Get authenticated user ID or throw
 */
function getCurrentUserId(req: Request): string {
  const userId = req.user?.id;
  if (!userId) {
    throw new UnauthorizedError('User not authenticated');
  }
  return userId;
}

/**
 * Build own profile response (GET /users/me and profile updates)
 */
async function buildMyProfileResponse(userId: string) {
  const user = await handleDatabaseOperation(
    () =>
      prisma.user.findUnique({
        where: { id: userId },
        select: {
          id: true,
          email: true,
          role: true,
          isVerified: true,
          passwordHash: true,
          requiresSetup: true,
          createdAt: true,
          profile: { select: myProfileSelect },
        },
      }),
    'fetching user profile'
  );

  if (!user || !user.profile) {
    throw new NotFoundError('Profile not found');
  }

  return {
    id: user.id,
    email: user.email,
    role: user.role,
    isEmailVerified: user.isVerified,
    hasPassword: Boolean(user.passwordHash),
    requiresProfileSetup: user.requiresSetup,
    createdAt: user.createdAt,
    profile: user.profile,
  };
}

// =================================
// OWN PROFILE
// =================================

/**
 * GET /users/me
 * Get own account + profile
 */
export const getMyProfile = asyncHandler(
  async (req: Request, res: Response) => {
    const userId = getCurrentUserId(req);

    const profile = await buildMyProfileResponse(userId);

    return sendSuccessResponse(
      res,
      profile,
      'Profile fetched successfully',
      200
    );
  }
);

/**
 * PATCH /users/profile
 * Update profile fields and/or profile photo (multipart/form-data or JSON)
 */
export const updateProfile = asyncHandler(
  async (req: Request, res: Response) => {
    const userId = getCurrentUserId(req);

    const validatedData = updateProfileSchema.safeParse(req.body ?? {});
    if (!validatedData.success) {
      throw new ValidationError(
        'Invalid profile data',
        validatedData.error.issues.map(issue => issue.message)
      );
    }

    // Drop fields that were not sent
    const provided = Object.fromEntries(
      Object.entries(validatedData.data).filter(
        ([, value]) => value !== undefined
      )
    ) as typeof validatedData.data;

    if (Object.keys(provided).length === 0 && !req.file) {
      throw new ValidationError('At least one field or an avatar is required');
    }

    const existingProfile = await handleDatabaseOperation(
      () =>
        prisma.userProfile.findUnique({
          where: { userId },
          select: { avatarKey: true },
        }),
      'fetching profile'
    );

    if (!existingProfile) {
      throw new NotFoundError('Profile not found');
    }

    const data: Prisma.UserProfileUpdateInput = { ...provided };

    // Upload only after validation passes, so a bad field doesn't leave an orphan file
    if (req.file) {
      const { url, key } = await uploadFile(req.file, AVATAR_UPLOAD);
      data.avatarUrl = url;
      data.avatarKey = key;
    }

    await handleDatabaseOperation(
      () => prisma.userProfile.update({ where: { userId }, data }),
      'updating profile'
    );

    // Remove the previous photo only after the new one is saved
    if (req.file && existingProfile.avatarKey) {
      await deleteFiles(existingProfile.avatarKey);
    }

    logger.info('Profile updated', {
      userId,
      fields: Object.keys(provided),
      avatarUpdated: Boolean(req.file),
    });

    const profile = await buildMyProfileResponse(userId);

    return sendSuccessResponse(
      res,
      profile,
      'Profile updated successfully',
      200
    );
  }
);

/**
 * PATCH /users/profile/setup/complete
 * Mark onboarding / profile setup as completed (requiresProfileSetup -> false)
 */
export const completeProfileSetup = asyncHandler(
  async (req: Request, res: Response) => {
    const userId = getCurrentUserId(req);

    await handleDatabaseOperation(
      () =>
        prisma.user.update({
          where: { id: userId },
          data: { requiresSetup: false },
        }),
      'completing profile setup'
    );

    logger.info('Profile setup completed', { userId });

    const profile = await buildMyProfileResponse(userId);

    return sendSuccessResponse(
      res,
      profile,
      'Profile setup completed successfully',
      200
    );
  }
);

/**
 * PUT /users/avatar
 * Upload or replace profile photo
 */
export const updateAvatar = asyncHandler(
  async (req: Request, res: Response) => {
    const userId = getCurrentUserId(req);

    if (!req.file) {
      throw new ValidationError('Photo file is required');
    }

    const profile = await handleDatabaseOperation(
      () =>
        prisma.userProfile.findUnique({
          where: { userId },
          select: { avatarKey: true },
        }),
      'fetching profile'
    );

    if (!profile) {
      throw new NotFoundError('Profile not found');
    }

    const { url, key } = await uploadFile(req.file, AVATAR_UPLOAD);

    await handleDatabaseOperation(
      () =>
        prisma.userProfile.update({
          where: { userId },
          data: { avatarUrl: url, avatarKey: key },
        }),
      'updating avatar'
    );

    // Remove the previous photo only after the new one is saved
    if (profile.avatarKey) {
      await deleteFiles(profile.avatarKey);
    }

    logger.info('Avatar updated', { userId });

    return sendSuccessResponse(
      res,
      { avatarUrl: url },
      'Profile photo updated successfully',
      200
    );
  }
);

/**
 * DELETE /users/avatar
 * Remove profile photo
 */
export const deleteAvatar = asyncHandler(
  async (req: Request, res: Response) => {
    const userId = getCurrentUserId(req);

    const profile = await handleDatabaseOperation(
      () =>
        prisma.userProfile.findUnique({
          where: { userId },
          select: { avatarKey: true },
        }),
      'fetching profile'
    );

    if (!profile) {
      throw new NotFoundError('Profile not found');
    }

    await handleDatabaseOperation(
      () =>
        prisma.userProfile.update({
          where: { userId },
          data: { avatarUrl: null, avatarKey: null },
        }),
      'removing avatar'
    );

    if (profile.avatarKey) {
      await deleteFiles(profile.avatarKey);
    }

    logger.info('Avatar removed', { userId });

    return sendSuccessResponse(
      res,
      null,
      'Profile photo removed successfully',
      200
    );
  }
);

// =================================
// ACCOUNT
// =================================

/**
 * DELETE /users/account
 * Soft delete account (password required for email/password accounts)
 */
export const deleteAccount = asyncHandler(
  async (req: Request, res: Response) => {
    const userId = getCurrentUserId(req);

    const validatedData = deleteAccountSchema.safeParse(req.body ?? {});
    if (!validatedData.success) {
      throw new ValidationError(
        'Invalid request data',
        validatedData.error.issues.map(issue => issue.message)
      );
    }

    const { password, reasons, feedback } = validatedData.data;

    const user = await handleDatabaseOperation(
      () =>
        prisma.user.findUnique({
          where: { id: userId },
          select: {
            id: true,
            email: true,
            role: true,
            passwordHash: true,
            profile: { select: { fullName: true, avatarKey: true } },
          },
        }),
      'fetching user'
    );

    if (!user) {
      throw new NotFoundError('User not found');
    }

    if (user.passwordHash) {
      if (!password) {
        throw new ValidationError(
          'Password is required to delete your account'
        );
      }
      const isPasswordValid = await bcrypt.compare(password, user.passwordHash);
      if (!isPasswordValid) {
        throw new ValidationError('Password is incorrect');
      }
    }

    await handleDatabaseOperation(
      () =>
        prisma.$transaction([
          prisma.accountDeletion.create({
            data: {
              userId,
              email: user.email,
              fullName: user.profile?.fullName,
              userRole: user.role,
              reasons: reasons ?? [],
              feedback,
              deletedBy: 'user',
              userAgent: req.headers['user-agent'],
              ipAddress: req.ip,
            },
          }),
          prisma.user.update({
            where: { id: userId },
            data: {
              isDeleted: true,
              deletedAt: new Date(),
              isActive: false,
              status: UserStatus.INACTIVE,
            },
          }),
          prisma.userProfile.updateMany({
            where: { userId },
            data: { avatarUrl: null, avatarKey: null },
          }),
          prisma.deviceToken.updateMany({
            where: { userId },
            data: { isActive: false },
          }),
          prisma.session.deleteMany({ where: { userId } }),
        ]),
      'deleting user account'
    );

    if (user.profile?.avatarKey) {
      await deleteFiles(user.profile.avatarKey);
    }

    logger.info('User account deleted', { userId });

    return sendSuccessResponse(res, null, 'Account deleted successfully', 200);
  }
);
