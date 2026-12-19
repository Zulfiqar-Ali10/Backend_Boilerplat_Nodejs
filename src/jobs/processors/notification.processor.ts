import { Job } from 'bullmq';
import {
  notifyUser,
  NotifyUserOptions,
  BulkNotifyOptions,
} from '../../../packages/utils/helpers/notification.helper';
import logger from '../../utils/logger';

/**
 * Process a single user notification (in-app + push, preferences checked in notifyUser)
 */
export async function processSendNotification(
  job: Job<NotifyUserOptions>
): Promise<void> {
  const { userId, category } = job.data;

  try {
    const result = await notifyUser(job.data);

    logger.info('Notification processed', {
      jobId: job.id,
      userId,
      category,
      ...result,
    });
  } catch (error: any) {
    logger.error('Failed to process notification', {
      jobId: job.id,
      userId,
      category,
      error: error.message,
    });
    throw error; // Will trigger retry
  }
}

/**
 * Process the same notification for many users
 * Individual failures are logged and do not fail the job
 */
export async function processSendBulkNotification(
  job: Job<BulkNotifyOptions>
): Promise<void> {
  const { userIds, ...options } = job.data;
  const results = { success: 0, failed: 0 };

  for (const [index, userId] of userIds.entries()) {
    try {
      await notifyUser({ ...options, userId });
      results.success++;
    } catch (error: any) {
      results.failed++;
      logger.error('Failed to send bulk notification to user', {
        jobId: job.id,
        userId,
        error: error.message,
      });
    }

    await job.updateProgress(Math.round(((index + 1) / userIds.length) * 100));
  }

  logger.info('Bulk notification job completed', {
    jobId: job.id,
    category: options.category,
    ...results,
  });
}
