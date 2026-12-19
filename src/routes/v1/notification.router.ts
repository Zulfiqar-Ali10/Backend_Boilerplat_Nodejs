import { Router } from 'express';
import {
  getNotifications,
  getUnreadCount,
  markAsRead,
  markAllAsRead,
  deleteNotif,
  registerDeviceToken,
  unregisterDeviceToken,
  getPreferences,
  updatePreferences,
  testNotification,
} from '../../controller/notification.controller';
import { authenticateToken } from '@packages/utils/middlewares/auth.middleware';

const router = Router();

// All routes require authentication
router.use(authenticateToken);

/**
 * @swagger
 * components:
 *   schemas:
 *     NotificationCategory:
 *       type: string
 *       enum: [WELCOME, ACCOUNT, PROMOTION, SYSTEM, TEST]
 *     Notification:
 *       type: object
 *       properties:
 *         id:
 *           type: string
 *         title:
 *           type: string
 *           example: Welcome aboard
 *         message:
 *           type: string
 *           example: Complete your profile to get started
 *         category:
 *           $ref: '#/components/schemas/NotificationCategory'
 *         priority:
 *           type: string
 *           example: normal
 *         isRead:
 *           type: boolean
 *         readAt:
 *           type: string
 *           format: date-time
 *           nullable: true
 *         actionUrl:
 *           type: string
 *           nullable: true
 *         actionLabel:
 *           type: string
 *           nullable: true
 *         actionData:
 *           type: object
 *           nullable: true
 *           description: 'Deep-link data, e.g. {"screen": "PROFILE_SETUP"}'
 *         createdAt:
 *           type: string
 *           format: date-time
 *     NotificationPreferences:
 *       type: object
 *       properties:
 *         accountUpdates:
 *           type: boolean
 *         promotions:
 *           type: boolean
 *         pushNotifications:
 *           type: boolean
 *         inAppNotifications:
 *           type: boolean
 *         emailNotifications:
 *           type: boolean
 */

// =================================
// NOTIFICATIONS
// =================================

/**
 * @swagger
 * /notifications:
 *   get:
 *     tags: [Notifications]
 *     summary: Get notifications
 *     description: |
 *       Newest first. The unread count is also returned in the `X-Unread-Count` header.
 *       New notifications are pushed live over Socket.io as `notification:new`.
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: query
 *         name: page
 *         schema:
 *           type: integer
 *           default: 1
 *       - in: query
 *         name: limit
 *         schema:
 *           type: integer
 *           default: 20
 *           maximum: 100
 *       - in: query
 *         name: unreadOnly
 *         schema:
 *           type: boolean
 *           default: false
 *       - in: query
 *         name: category
 *         schema:
 *           $ref: '#/components/schemas/NotificationCategory'
 *     responses:
 *       200:
 *         description: Notifications fetched
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 data:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/Notification'
 *                 pagination:
 *                   type: object
 *                   properties:
 *                     page:
 *                       type: integer
 *                     limit:
 *                       type: integer
 *                     total:
 *                       type: integer
 *                     totalPages:
 *                       type: integer
 */
router.get('/', getNotifications);

/**
 * @swagger
 * /notifications/unread/count:
 *   get:
 *     tags: [Notifications]
 *     summary: Get unread count
 *     description: Badge count for the bell icon.
 *     security:
 *       - BearerAuth: []
 *     responses:
 *       200:
 *         description: Unread count
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 data:
 *                   type: object
 *                   properties:
 *                     unreadCount:
 *                       type: integer
 *                       example: 3
 */
router.get('/unread/count', getUnreadCount);

/**
 * @swagger
 * /notifications/read-all:
 *   patch:
 *     tags: [Notifications]
 *     summary: Mark all notifications as read
 *     security:
 *       - BearerAuth: []
 *     responses:
 *       200:
 *         description: All marked as read (data.count = number updated)
 */
router.patch('/read-all', markAllAsRead);

// =================================
// DEVICE TOKENS
// =================================

/**
 * @swagger
 * /notifications/device-token:
 *   post:
 *     tags: [Notifications]
 *     summary: Register FCM device token
 *     description: |
 *       Call after login/sign-up and whenever FCM refreshes the token. If the token
 *       was registered to another account on the same device, it is moved to this user.
 *     security:
 *       - BearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [token, platform]
 *             properties:
 *               token:
 *                 type: string
 *               platform:
 *                 type: string
 *                 enum: [IOS, ANDROID, WEB]
 *     responses:
 *       201:
 *         description: Device token registered
 *       400:
 *         description: Validation error
 *   delete:
 *     tags: [Notifications]
 *     summary: Unregister FCM device token
 *     description: Logout already removes the token when `fcmToken` is sent to /auth/logout.
 *     security:
 *       - BearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [token]
 *             properties:
 *               token:
 *                 type: string
 *     responses:
 *       200:
 *         description: Device token unregistered
 */
router.post('/device-token', registerDeviceToken);
router.delete('/device-token', unregisterDeviceToken);

// =================================
// PREFERENCES
// =================================

/**
 * @swagger
 * /notifications/preferences:
 *   get:
 *     tags: [Notifications]
 *     summary: Get notification preferences
 *     description: Returns defaults (all on) if the user never saved preferences.
 *     security:
 *       - BearerAuth: []
 *     responses:
 *       200:
 *         description: Preferences
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 data:
 *                   $ref: '#/components/schemas/NotificationPreferences'
 *   patch:
 *     tags: [Notifications]
 *     summary: Update notification preferences
 *     description: |
 *       Send only the toggles being changed. Category toggles control which
 *       notifications are sent; channel toggles (push / in-app / email) control where.
 *     security:
 *       - BearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             $ref: '#/components/schemas/NotificationPreferences'
 *     responses:
 *       200:
 *         description: Updated preferences
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 success:
 *                   type: boolean
 *                 data:
 *                   $ref: '#/components/schemas/NotificationPreferences'
 *       400:
 *         description: Validation error or unknown field
 */
router.get('/preferences', getPreferences);
router.patch('/preferences', updatePreferences);

// =================================
// TESTING
// =================================

/**
 * @swagger
 * /notifications/test:
 *   post:
 *     tags: [Notifications]
 *     summary: Send a test notification to yourself
 *     description: Available outside production, or to admins in production.
 *     security:
 *       - BearerAuth: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [title, message]
 *             properties:
 *               title:
 *                 type: string
 *               message:
 *                 type: string
 *               category:
 *                 $ref: '#/components/schemas/NotificationCategory'
 *               sendPush:
 *                 type: boolean
 *                 default: true
 *     responses:
 *       201:
 *         description: Test notification sent (data.notificationId, data.pushSent)
 *       403:
 *         description: Not available in production for non-admins
 */
router.post('/test', testNotification);

// =================================
// SINGLE NOTIFICATION
// =================================

/**
 * @swagger
 * /notifications/{id}/read:
 *   patch:
 *     tags: [Notifications]
 *     summary: Mark a notification as read
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Marked as read
 *       404:
 *         description: Notification not found
 */
router.patch('/:id/read', markAsRead);

/**
 * @swagger
 * /notifications/{id}:
 *   delete:
 *     tags: [Notifications]
 *     summary: Delete a notification
 *     security:
 *       - BearerAuth: []
 *     parameters:
 *       - in: path
 *         name: id
 *         required: true
 *         schema:
 *           type: string
 *     responses:
 *       200:
 *         description: Deleted
 *       404:
 *         description: Notification not found
 */
router.delete('/:id', deleteNotif);

export default router;
