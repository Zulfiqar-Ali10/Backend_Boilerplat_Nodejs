/**
 * Socket.io Connection Handler
 * Handles new socket connections and disconnections.
 * Register feature handlers (registerXHandlers) here.
 */

import { Server, Socket } from 'socket.io';
import { logger } from '../../utils/logger';
import { SOCKET_EVENTS } from '../events';
import { registerPresenceHandlers } from './presence.handler';

/**
 * Handle new socket connection
 */
export const connectionHandler = (io: Server) => {
  return (socket: Socket) => {
    const userId = socket.data.user.id;

    logger.info('Client connected', {
      socketId: socket.id,
      userId,
    });

    // Personal room for direct events (notifications, etc.) - see emitToUser()
    socket.join(`user:${userId}`);

    // Register handlers before any await so no early events are missed
    registerPresenceHandlers(io, socket);

    socket.on(SOCKET_EVENTS.DISCONNECT, reason => {
      logger.info('Client disconnected', {
        socketId: socket.id,
        userId,
        reason,
      });
    });

    socket.on(SOCKET_EVENTS.ERROR, error => {
      logger.error('Socket error', {
        socketId: socket.id,
        userId,
        error: error.message,
      });
    });
  };
};
