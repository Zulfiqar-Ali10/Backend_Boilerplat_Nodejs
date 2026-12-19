/**
 * Socket.io Server Initialization
 * Main Socket.io server setup with configuration
 */

import { Server as HttpServer } from 'http';
import { Server, ServerOptions } from 'socket.io';
import { createAdapter } from '@socket.io/redis-adapter';
import { logger } from '../utils/logger';
import { createRedisClient } from '../config/redis';
import { authenticateSocket } from './auth.middleware';
import { connectionHandler } from './handlers/connection.handler';
import { getSocketIO, setSocketIO } from './io';

let io: Server | null = null;

/**
 * Initialize Socket.io Server
 */
export async function initializeSocketServer(
  httpServer: HttpServer
): Promise<Server> {
  try {
    // Socket.io configuration
    const socketOptions: Partial<ServerOptions> = {
      cors: {
        // Allow all origins in development, specific origins in production
        origin:
          process.env.NODE_ENV === 'development'
            ? true // Allow all origins in dev (for mobile apps)
            : process.env.SOCKET_CORS_ORIGINS?.split(',') || [
                'http://localhost:3000',
              ],
        credentials: true,
        methods: ['GET', 'POST'],
      },
      transports: ['websocket', 'polling'],
      pingTimeout: 60000,
      pingInterval: 25000,
      connectTimeout: 45000,
      maxHttpBufferSize: 1e6, // 1 MB per message (upload files over HTTP, not sockets)
    };

    // Create Socket.io server
    io = new Server(httpServer, socketOptions);
    setSocketIO(io);

    // Setup Redis adapter (if enabled)
    if (process.env.SOCKET_REDIS_ENABLED === 'true') {
      await setupRedisAdapter(io);
    }

    // Apply authentication middleware
    io.use(authenticateSocket);

    // Handle connections
    io.on('connection', connectionHandler(io));

    logger.info('Socket.io server initialized', {
      redisEnabled: process.env.SOCKET_REDIS_ENABLED === 'true',
      corsOrigins: process.env.SOCKET_CORS_ORIGINS,
    });

    return io;
  } catch (error) {
    logger.error('Failed to initialize Socket.io server', {
      error: error instanceof Error ? error.message : 'Unknown error',
    });
    throw error;
  }
}

/**
 * Setup Redis adapter for horizontal scaling
 */
async function setupRedisAdapter(io: Server): Promise<void> {
  try {
    // Pub/sub clients share the REDIS_* settings used by BullMQ
    const pubClient = createRedisClient();
    const subClient = pubClient.duplicate();

    io.adapter(createAdapter(pubClient, subClient));

    logger.info('Redis adapter configured for Socket.io');
  } catch (error) {
    logger.warn('Failed to setup Redis adapter, continuing without it', {
      error: error instanceof Error ? error.message : 'Unknown error',
    });
  }
}

/**
 * Close Socket.io server
 */
export async function closeSocketServer(): Promise<void> {
  if (io) {
    io.close();
    io = null;
    setSocketIO(null);
    logger.info('Socket.io server closed');
  }
}

export { Server, getSocketIO };
