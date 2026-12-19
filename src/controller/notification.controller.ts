import { Request, Response } from 'express';
import {
  asyncHandler,
  sendSuccessResponse,
} from '../../packages/error-handaler/error-middleware';
import { sendPaginatedResponse } from '../../packages/error-handaler/helpers';
import {
  ValidationError,
  UnauthorizedError,
  ForbiddenError,
} from '../../packages/error-handaler';
import {
  getUserNotifications,
  getUnreadNotificationCount,
  markNotificationAsRead,
  markAllNotificationsAsRead,
  deleteNotification,
  registerFCMToken,
  unregisterFCMToken,
  getNotificationPreferences,
  updateNotificationPreferences,
  notifyUser,
} from '../../packages/utils/helpers/notification.helper';
import {
  getNotificationsQuerySchema,
  registerDeviceTokenSchema,
  unregisterDeviceTokenSchema,
  updateNotificationPreferencesSchema,
  testNotificationSchema,
} from '../../packages/libs/database/validators/notification.validators';
import { UserRole } from '@prisma/client';
import logger from '../utils/logger';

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

// =================================
// NOTIFICATIONS
// =================================

/**
 * GET /notifications
 * Paginated notifications (newest first)
 */
export const getNotifications = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const userId = getCurrentUserId(req);

    const validatedQuery = getNotificationsQuerySchema.safeParse(req.query);
    if (!validatedQuery.success) {
      throw new ValidationError(
        'Invalid query',
        validatedQuery.error.issues.map(issue => issue.message)
      );
    }

    const { page, limit, unreadOnly, category } = validatedQuery.data;

    const { notifications, total, unreadCount } = await getUserNotifications(
      userId,
      { page, limit, unreadOnly, category }
    );

    res.setHeader('X-Unread-Count', unreadCount.toString());

    sendPaginatedResponse(
      res,
      notifications,
      { page, limit, total, totalPages: Math.ceil(total / limit) },
      'Notifications fetched successfully'
    );
  }
);

/**
 * GET /notifications/unread/count
 * Unread count for the bell badge
 */
export const getUnreadCount = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const userId = getCurrentUserId(req);

    const unreadCount = await getUnreadNotificationCount(userId);

    sendSuccessResponse(
      res,
      { unreadCount },
      'Unread count fetched successfully'
    );
  }
);

/**
 * PATCH /notifications/:id/read
 */
export const markAsRead = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const userId = getCurrentUserId(req);

    await markNotificationAsRead(req.params.id as string, userId);

    sendSuccessResponse(res, null, 'Notification marked as read');
  }
);

/**
 * PATCH /notifications/read-all
 */
export const markAllAsRead = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const userId = getCurrentUserId(req);

    const count = await markAllNotificationsAsRead(userId);

    sendSuccessResponse(res, { count }, 'All notifications marked as read');
  }
);

/**
 * DELETE /notifications/:id
 */
export const deleteNotif = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const userId = getCurrentUserId(req);

    await deleteNotification(req.params.id as string, userId);

    sendSuccessResponse(res, null, 'Notification deleted successfully');
  }
);

// =================================
// DEVICE TOKENS
// =================================

/**
 * POST /notifications/device-token
 * Register FCM token (call after login and whenever FCM refreshes the token)
 */
export const registerDeviceToken = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const userId = getCurrentUserId(req);

    const validatedData = registerDeviceTokenSchema.safeParse(req.body);
    if (!validatedData.success) {
      throw new ValidationError(
        'Invalid device token data',
        validatedData.error.issues.map(issue => issue.message)
      );
    }

    const { token, platform } = validatedData.data;
    await registerFCMToken(userId, token, platform);

    sendSuccessResponse(res, null, 'Device token registered successfully', 201);
  }
);

/**
 * DELETE /notifications/device-token
 */
export const unregisterDeviceToken = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const userId = getCurrentUserId(req);

    const validatedData = unregisterDeviceTokenSchema.safeParse(req.body);
    if (!validatedData.success) {
      throw new ValidationError(
        'Invalid device token data',
        validatedData.error.issues.map(issue => issue.message)
      );
    }

    await unregisterFCMToken(userId, validatedData.data.token);

    sendSuccessResponse(res, null, 'Device token unregistered successfully');
  }
);

// =================================
// PREFERENCES
// =================================

/**
 * GET /notifications/preferences
 */
export const getPreferences = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const userId = getCurrentUserId(req);

    const preferences = await getNotificationPreferences(userId);

    sendSuccessResponse(res, preferences, 'Preferences fetched successfully');
  }
);

/**
 * PATCH /notifications/preferences
 */
export const updatePreferences = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const userId = getCurrentUserId(req);

    const validatedData = updateNotificationPreferencesSchema.safeParse(
      req.body
    );
    if (!validatedData.success) {
      throw new ValidationError(
        'Invalid preferences',
        validatedData.error.issues.map(issue => issue.message)
      );
    }

    const preferences = await updateNotificationPreferences(
      userId,
      validatedData.data
    );

    logger.info('Notification preferences updated', {
      userId,
      changes: validatedData.data,
    });

    sendSuccessResponse(
      res,
      preferences,
      'Notification preferences updated successfully'
    );
  }
);

// =================================
// TESTING
// =================================

/**
 * POST /notifications/test
 * Send a notification to yourself (non-production, or admins)
 */
export const testNotification = asyncHandler(
  async (req: Request, res: Response): Promise<void> => {
    const userId = getCurrentUserId(req);

    const isAdmin =
      req.user?.role === UserRole.ADMIN ||
      req.user?.role === UserRole.SUPER_ADMIN;
    if (process.env.NODE_ENV === 'production' && !isAdmin) {
      throw new ForbiddenError('Test notifications are not available');
    }

    const validatedData = testNotificationSchema.safeParse(req.body);
    if (!validatedData.success) {
      throw new ValidationError(
        'Invalid notification data',
        validatedData.error.issues.map(issue => issue.message)
      );
    }

    const { title, message, category, sendPush } = validatedData.data;

    const result = await notifyUser({
      userId,
      category,
      title,
      message,
      sendPush,
    });

    sendSuccessResponse(
      res,
      result,
      'Test notification sent successfully',
      201
    );
  }
);
