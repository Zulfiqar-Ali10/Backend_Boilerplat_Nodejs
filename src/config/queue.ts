import { Queue, QueueOptions } from 'bullmq';
import logger from '../utils/logger';
import { redisConnection } from './redis';

// Default queue options
export const defaultQueueOptions: QueueOptions = {
  connection: redisConnection,
  defaultJobOptions: {
    attempts: 3,
    backoff: {
      type: 'exponential',
      delay: 5000, // 5 seconds
    },
    removeOnComplete: {
      age: 24 * 3600, // Keep completed jobs for 24 hours
      count: 1000, // Keep last 1000 completed jobs
    },
    removeOnFail: {
      age: 7 * 24 * 3600, // Keep failed jobs for 7 days
      count: 5000, // Keep last 5000 failed jobs
    },
  },
};

// =================================
// QUEUES
// Add one queue per job family; register its worker in src/jobs/workers.ts
// =================================

export const notificationQueue = new Queue('notification', defaultQueueOptions);

const allQueues = [notificationQueue];

// Graceful shutdown
export const closeQueues = async (): Promise<void> => {
  logger.info('Closing BullMQ queues...');
  await Promise.all(allQueues.map(queue => queue.close()));
  logger.info('All queues closed successfully');
};
