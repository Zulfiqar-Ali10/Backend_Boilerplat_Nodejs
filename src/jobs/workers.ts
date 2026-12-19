import { Worker, WorkerOptions } from 'bullmq';
import {
  processSendNotification,
  processSendBulkNotification,
} from './processors/notification.processor';
import { redisConnection } from '../config/redis';
import logger from '../../src/utils/logger';

// =================================
// WORKERS
// One worker per queue (src/config/queue.ts); job logic lives in ./processors
// =================================

// Notification worker
export const notificationWorker = new Worker(
  'notification',
  async job => {
    switch (job.name) {
      case 'send-notification':
        return await processSendNotification(job);
      case 'send-bulk':
        return await processSendBulkNotification(job);
      default:
        logger.warn(`Unknown notification job type: ${job.name}`);
    }
  },
  {
    connection: redisConnection,
    concurrency: 10,
    limiter: {
      max: 20, // Max 20 notifications
      duration: 1000, // Per second (respects Firebase limits)
    },
  } as WorkerOptions
);

notificationWorker.on('completed', job => {
  logger.info(`Notification job ${job.id} (${job.name}) completed`);
});

notificationWorker.on('failed', (job, err) => {
  logger.error(`Notification job ${job?.id} (${job?.name}) failed:`, err);
});

notificationWorker.on('error', err => {
  logger.error('Notification worker error:', err);
});

const allWorkers = [notificationWorker];

// Graceful shutdown
export const closeWorkers = async (): Promise<void> => {
  logger.info('Closing BullMQ workers...');
  await Promise.all(allWorkers.map(worker => worker.close()));
  logger.info('All workers closed successfully');
};
