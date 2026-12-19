import prisma from '@packages/libs/prisma';
import {
  DevicePlatform,
  NotificationPreference,
  NotificationType,
  Prisma,
} from '@prisma/client';
import type { MulticastMessage } from 'firebase-admin/messaging';
import {
  firebaseMessaging,
  isFirebaseConfigured,
} from '../../../src/config/firebase';
import logger from '../../../src/utils/logger';
import { notificationQueue } from '../../../src/config/queue';
import { emitToUser } from '../../../src/socket/io';
import { SOCKET_EVENTS } from '../../../src/socket/events';
import { NotificationCategory } from '@packages/libs/database/enums';
import { NotFoundError } from '../../error-handaler';

// =================================
// TYPES
// =================================

export interface PushNotificationPayload {
  title: string;
  message: string;
  data?: Record<string, string>;
  imageUrl?: string;
  priority?: 'high' | 'normal';
  sound?: string;
  badge?: number;
}

export interface NotifyUserOptions {
  userId: string;
  category: NotificationCategory;
  title: string;
  message: string;
  // Deep-link data for the app (e.g. { screen: 'BOOKING', bookingId })
  data?: Record<string, string | number | boolean | null | undefined>;
  actionUrl?: string;
  actionLabel?: string;
  imageUrl?: string;
  priority?: 'normal' | 'high';
  sendInApp?: boolean; // Default true
  sendPush?: boolean; // Default true
}

export type BulkNotifyOptions = Omit<NotifyUserOptions, 'userId'> & {
  userIds: string[];
};

// =================================
// PREFERENCES
// =================================

type PreferenceToggles = Omit<
  NotificationPreference,
  'id' | 'userId' | 'createdAt' | 'updatedAt'
>;

// Keep in sync with the NotificationPreference model
export const DEFAULT_NOTIFICATION_PREFERENCES: PreferenceToggles = {
  accountUpdates: true,
  promotions: true,
  pushNotifications: true,
  inAppNotifications: true,
  emailNotifications: true,
};

const PREFERENCE_TOGGLE_SELECT = Object.fromEntries(
  Object.keys(DEFAULT_NOTIFICATION_PREFERENCES).map(key => [key, true])
) as Record<keyof PreferenceToggles, true>;

// Category -> preference toggle (null = always delivered)
const CATEGORY_PREFERENCE_FIELD: Record<
  NotificationCategory,
  keyof PreferenceToggles | null
> = {
  [NotificationCategory.WELCOME]: 'accountUpdates',
  [NotificationCategory.ACCOUNT]: 'accountUpdates',
  [NotificationCategory.PROMOTION]: 'promotions',
  [NotificationCategory.SYSTEM]: null,
  [NotificationCategory.TEST]: null,
};

/**
 * Get a user's notification preferences (defaults if never saved)
 */
export async function getNotificationPreferences(
  userId: string
): Promise<PreferenceToggles> {
  const preferences = await prisma.notificationPreference.findUnique({
    where: { userId },
    select: PREFERENCE_TOGGLE_SELECT,
  });

  return preferences ?? { ...DEFAULT_NOTIFICATION_PREFERENCES };
}

/**
 * Update notification preferences (creates the row on first save)
 */
export async function updateNotificationPreferences(
  userId: string,
  updates: Partial<PreferenceToggles>
): Promise<PreferenceToggles> {
  await prisma.notificationPreference.upsert({
    where: { userId },
    create: { userId, ...updates },
    update: updates,
  });

  return getNotificationPreferences(userId);
}

/**
 * Whether a category is enabled in the user's preferences
 */
function isCategoryEnabled(
  preferences: PreferenceToggles,
  category: NotificationCategory
): boolean {
  const field = CATEGORY_PREFERENCE_FIELD[category];
  return field ? preferences[field] : true;
}

// =================================
// DELIVERY
// =================================

/**
 * Create in-app notification and send push, respecting the user's preferences
 */
export async function notifyUser(options: NotifyUserOptions): Promise<{
  notificationId: string | null;
  pushSent: boolean;
}> {
  const {
    userId,
    category,
    title,
    message,
    data = {},
    actionUrl,
    actionLabel,
    imageUrl,
    priority = 'normal',
    sendInApp = true,
    sendPush = true,
  } = options;

  const preferences = await getNotificationPreferences(userId);

  if (!isCategoryEnabled(preferences, category)) {
    logger.info('Notification category disabled for user', {
      userId,
      category,
    });
    return { notificationId: null, pushSent: false };
  }

  let notificationId: string | null = null;

  if (sendInApp && preferences.inAppNotifications) {
    const notification = await prisma.notification.create({
      data: {
        userId,
        title,
        message,
        type: NotificationType.IN_APP,
        category,
        priority,
        actionUrl,
        actionLabel,
        actionData: data as Prisma.InputJsonValue,
      },
      select: {
        id: true,
        title: true,
        message: true,
        category: true,
        priority: true,
        actionUrl: true,
        actionLabel: true,
        actionData: true,
        createdAt: true,
      },
    });
    notificationId = notification.id;

    // Real-time update for open apps (no-op when the user isn't connected)
    emitToUser(userId, SOCKET_EVENTS.NOTIFICATION_NEW, notification);
  }

  let pushSent = false;

  if (sendPush && preferences.pushNotifications) {
    const unreadCount = await getUnreadNotificationCount(userId);

    pushSent = await sendPushToUser(userId, {
      title,
      message,
      imageUrl,
      priority: priority === 'high' ? 'high' : 'normal',
      badge: unreadCount,
      data: toPushData({
        ...data,
        category,
        notificationId,
        actionUrl,
      }),
    });
  }

  return { notificationId, pushSent };
}

/**
 * FCM data payload values must be strings
 */
function toPushData(
  data: Record<string, string | number | boolean | null | undefined>
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(data)
      .filter(([, value]) => value !== null && value !== undefined)
      .map(([key, value]) => [key, String(value)])
  );
}

// =================================
// QUEUE HELPERS
// =================================

/**
 * Queue a notification for one user (non-blocking)
 */
export async function queueNotification(
  options: NotifyUserOptions
): Promise<void> {
  try {
    await notificationQueue.add('send-notification', options);
    logger.info('Notification queued', {
      userId: options.userId,
      category: options.category,
    });
  } catch (error: any) {
    logger.error('Failed to queue notification', {
      error: error.message,
      userId: options.userId,
      category: options.category,
    });
    throw error;
  }
}

/**
 * Queue the same notification for many users (non-blocking)
 */
export async function queueBulkNotification(
  options: BulkNotifyOptions
): Promise<void> {
  try {
    await notificationQueue.add('send-bulk', options, {
      attempts: 2,
      backoff: { type: 'exponential', delay: 10000 },
    });
    logger.info('Bulk notification queued', {
      userCount: options.userIds.length,
      category: options.category,
    });
  } catch (error: any) {
    logger.error('Failed to queue bulk notification', {
      error: error.message,
      userCount: options.userIds.length,
    });
    throw error;
  }
}

/**
 * Queue welcome notification after sign-up
 */
export async function sendWelcomeNotification(
  userId: string,
  userName: string
): Promise<void> {
  const appName = process.env.APP_NAME || 'our app';

  await queueNotification({
    userId,
    category: NotificationCategory.WELCOME,
    title: `Welcome to ${appName}`,
    message: `Hi ${userName}, we're glad you're here. Complete your profile to get started.`,
    actionLabel: 'Complete Profile',
    data: { screen: 'PROFILE_SETUP' },
  });
}

// =================================
// PUSH NOTIFICATION FUNCTIONS
// =================================

const INVALID_TOKEN_ERRORS = [
  'messaging/invalid-registration-token',
  'messaging/registration-token-not-registered',
];

/**
 * Send push notification to multiple devices
 */
export async function sendPushToTokens(
  tokens: string[],
  payload: PushNotificationPayload
): Promise<{
  successCount: number;
  failureCount: number;
  invalidTokens: string[];
}> {
  const results = {
    successCount: 0,
    failureCount: 0,
    invalidTokens: [] as string[],
  };

  if (tokens.length === 0) {
    return results;
  }

  if (!isFirebaseConfigured()) {
    logger.warn('Push skipped: Firebase is not configured', {
      tokenCount: tokens.length,
    });
    results.failureCount = tokens.length;
    return results;
  }

  // FCM supports batch sending up to 500 tokens
  const batchSize = 500;
  for (let i = 0; i < tokens.length; i += batchSize) {
    const batch = tokens.slice(i, i + batchSize);

    try {
      const message: MulticastMessage = {
        tokens: batch,
        notification: {
          title: payload.title,
          body: payload.message,
          ...(payload.imageUrl && { imageUrl: payload.imageUrl }),
        },
        data: payload.data || {},
        apns: {
          payload: {
            aps: {
              sound: payload.sound || 'default',
              badge: payload.badge ?? 0,
              contentAvailable: true,
            },
          },
        },
        android: {
          priority: payload.priority || 'high',
          notification: {
            sound: payload.sound || 'default',
            channelId: 'default',
          },
        },
      };

      const response = await firebaseMessaging().sendEachForMulticast(message);

      results.successCount += response.successCount;
      results.failureCount += response.failureCount;

      response.responses.forEach((resp, idx) => {
        if (
          !resp.success &&
          resp.error &&
          INVALID_TOKEN_ERRORS.includes(resp.error.code)
        ) {
          results.invalidTokens.push(batch[idx]);
        }
      });
    } catch (error: any) {
      logger.error('Failed to send batch push notifications', {
        error: error.message,
        batchSize: batch.length,
      });
      results.failureCount += batch.length;
    }
  }

  return results;
}

/**
 * Send push notification to all of a user's active devices
 * (preferences are checked by notifyUser)
 */
export async function sendPushToUser(
  userId: string,
  payload: PushNotificationPayload
): Promise<boolean> {
  try {
    const deviceTokens = await prisma.deviceToken.findMany({
      where: { userId, isActive: true },
      select: { token: true },
    });

    if (deviceTokens.length === 0) {
      logger.info('No FCM tokens registered for user', { userId });
      return false;
    }

    const result = await sendPushToTokens(
      deviceTokens.map(dt => dt.token),
      payload
    );

    if (result.invalidTokens.length > 0) {
      await prisma.deviceToken.deleteMany({
        where: { userId, token: { in: result.invalidTokens } },
      });
      logger.info('Removed invalid FCM tokens', {
        userId,
        removedCount: result.invalidTokens.length,
      });
    }

    return result.successCount > 0;
  } catch (error: any) {
    logger.error('Failed to send push to user', {
      error: error.message,
      userId,
    });
    return false;
  }
}

// =================================
// DEVICE TOKENS
// =================================

/**
 * Register FCM token for a user
 * A device token belongs to one user, so it is moved if another account signs in on the device
 */
export async function registerFCMToken(
  userId: string,
  token: string,
  platform: DevicePlatform
): Promise<void> {
  await prisma.deviceToken.upsert({
    where: { token },
    create: { userId, token, platform, isActive: true },
    update: { userId, platform, isActive: true, lastUsed: new Date() },
  });

  logger.info('FCM token registered', { userId, platform });
}

/**
 * Unregister FCM token for a user
 */
export async function unregisterFCMToken(
  userId: string,
  token: string
): Promise<void> {
  await prisma.deviceToken.deleteMany({ where: { userId, token } });

  logger.info('FCM token unregistered', { userId });
}

// =================================
// NOTIFICATION QUERIES
// =================================

/**
 * Get user notifications with pagination
 */
export async function getUserNotifications(
  userId: string,
  options: {
    page: number;
    limit: number;
    unreadOnly?: boolean;
    category?: NotificationCategory;
  }
) {
  const { page, limit, unreadOnly = false, category } = options;

  const where: Prisma.NotificationWhereInput = {
    userId,
    isDeleted: false,
    ...(unreadOnly && { isRead: false }),
    ...(category && { category }),
  };

  const [notifications, total, unreadCount] = await Promise.all([
    prisma.notification.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: limit,
      skip: (page - 1) * limit,
      select: {
        id: true,
        title: true,
        message: true,
        category: true,
        priority: true,
        isRead: true,
        readAt: true,
        actionUrl: true,
        actionLabel: true,
        actionData: true,
        createdAt: true,
      },
    }),
    prisma.notification.count({ where }),
    getUnreadNotificationCount(userId),
  ]);

  return { notifications, total, unreadCount };
}

/**
 * Count unread notifications (bell badge)
 */
export function getUnreadNotificationCount(userId: string): Promise<number> {
  return prisma.notification.count({
    where: { userId, isRead: false, isDeleted: false },
  });
}

/**
 * Mark notification as read
 */
export async function markNotificationAsRead(
  notificationId: string,
  userId: string
): Promise<void> {
  const result = await prisma.notification.updateMany({
    where: { id: notificationId, userId, isDeleted: false },
    data: { isRead: true, readAt: new Date() },
  });

  if (result.count === 0) {
    throw new NotFoundError('Notification not found');
  }
}

/**
 * Mark all notifications as read
 */
export async function markAllNotificationsAsRead(
  userId: string
): Promise<number> {
  const result = await prisma.notification.updateMany({
    where: { userId, isRead: false, isDeleted: false },
    data: { isRead: true, readAt: new Date() },
  });

  return result.count;
}

/**
 * Soft delete notification
 */
export async function deleteNotification(
  notificationId: string,
  userId: string
): Promise<void> {
  const result = await prisma.notification.updateMany({
    where: { id: notificationId, userId, isDeleted: false },
    data: { isDeleted: true, deletedAt: new Date(), deletedBy: userId },
  });

  if (result.count === 0) {
    throw new NotFoundError('Notification not found');
  }
}
