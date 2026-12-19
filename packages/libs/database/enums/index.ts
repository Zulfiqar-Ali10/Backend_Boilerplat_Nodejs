// Stored in Notification.category and sent as `category` in push data.
// When adding a category, map it to a preference toggle in
// packages/utils/helpers/notification.helper.ts (CATEGORY_PREFERENCE_FIELD).
export enum NotificationCategory {
  WELCOME = 'WELCOME', // Sent after sign-up
  ACCOUNT = 'ACCOUNT', // Security / account changes
  PROMOTION = 'PROMOTION', // Marketing (user can opt out)
  SYSTEM = 'SYSTEM', // Always delivered
  TEST = 'TEST', // POST /notifications/test
}
