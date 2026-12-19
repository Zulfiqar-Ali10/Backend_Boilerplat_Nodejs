import Redis from 'ioredis';

/**
 * Shared Redis settings (BullMQ queues/workers + Socket.io adapter)
 * REDIS_HOST / REDIS_PORT / REDIS_PASSWORD / REDIS_DB
 */
export const redisConnection = {
  host: process.env.REDIS_HOST || 'localhost',
  port: parseInt(process.env.REDIS_PORT || '6379', 10),
  password: process.env.REDIS_PASSWORD || undefined,
  db: parseInt(process.env.REDIS_DB || '0', 10),
  maxRetriesPerRequest: null, // Required by BullMQ
  enableReadyCheck: false,
};

/**
 * New ioredis client with the shared settings
 */
export const createRedisClient = (): Redis => new Redis(redisConnection);
