import { z } from 'zod';
import { DevicePlatform } from '@prisma/client';
import { NotificationCategory } from '../enums';

// =================================
// NOTIFICATION VALIDATORS
// =================================

/**
 * For GET /notifications
 */
export const getNotificationsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  unreadOnly: z
    .enum(['true', 'false'])
    .optional()
    .transform(value => value === 'true'),
  category: z.nativeEnum(NotificationCategory).optional(),
});

/**
 * For POST /notifications/device-token
 */
export const registerDeviceTokenSchema = z.object({
  token: z.string().trim().min(1, 'FCM token is required').max(4096),
  platform: z.nativeEnum(DevicePlatform),
});

/**
 * For DELETE /notifications/device-token
 */
export const unregisterDeviceTokenSchema = z.object({
  token: z.string().trim().min(1, 'FCM token is required'),
});

/**
 * For PATCH /notifications/preferences
 * Keep in sync with the NotificationPreference model
 */
export const updateNotificationPreferencesSchema = z
  .object({
    accountUpdates: z.boolean(),
    promotions: z.boolean(),
    pushNotifications: z.boolean(),
    inAppNotifications: z.boolean(),
    emailNotifications: z.boolean(),
  })
  .partial()
  .strict()
  .refine(data => Object.keys(data).length > 0, {
    message: 'At least one preference is required',
  });

/**
 * For POST /notifications/test
 */
export const testNotificationSchema = z.object({
  title: z.string().trim().min(1).max(200),
  message: z.string().trim().min(1).max(1000),
  category: z
    .nativeEnum(NotificationCategory)
    .optional()
    .default(NotificationCategory.TEST),
  sendPush: z.boolean().optional().default(true),
});

export type UpdateNotificationPreferencesInput = z.infer<
  typeof updateNotificationPreferencesSchema
>;
