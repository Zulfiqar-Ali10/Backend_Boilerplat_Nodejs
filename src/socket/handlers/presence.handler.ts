/**
 * Socket.io Presence Handler
 * Tracks which users are online and keeps User.lastActiveAt up to date.
 *
 * Note: the online map is in-memory, per server instance. With several instances
 * (SOCKET_REDIS_ENABLED=true) move it to Redis.
 */

import { Server, Socket } from 'socket.io';
import { logger } from '../../utils/logger';
import { SOCKET_EVENTS } from '../events';
import prisma from '../../../packages/libs/prisma';

// userId -> Set of socketIds
const onlineUsers = new Map<string, Set<string>>();

const MAX_PRESENCE_CHECK = 200;

/**
 * Register presence event handlers
 */
export const registerPresenceHandlers = (_io: Server, socket: Socket) => {
  const userId = socket.data.user.id;

  const wasOnline = isUserOnline(userId);
  if (!onlineUsers.has(userId)) {
    onlineUsers.set(userId, new Set());
  }
  onlineUsers.get(userId)!.add(socket.id);

  // First socket for this user -> came online
  if (!wasOnline) {
    void updateLastActive(userId);
  }

  // Client asks which of the given users are online
  // Add your own visibility rules here (e.g. only users you share a booking with)
  socket.on(SOCKET_EVENTS.PRESENCE_CHECK, (data: { userIds?: unknown }) => {
    const userIds = Array.isArray(data?.userIds)
      ? data.userIds
          .filter((id): id is string => typeof id === 'string')
          .slice(0, MAX_PRESENCE_CHECK)
      : [];

    socket.emit(SOCKET_EVENTS.PRESENCE_CHECK, {
      online: userIds.filter(isUserOnline),
    });
  });

  socket.on(SOCKET_EVENTS.DISCONNECT, () => {
    const sockets = onlineUsers.get(userId);
    if (!sockets) return;

    sockets.delete(socket.id);

    // Last socket closed -> offline
    if (sockets.size === 0) {
      onlineUsers.delete(userId);
      void updateLastActive(userId);
    }
  });
};

/**
 * Persist last active time ("last seen")
 */
async function updateLastActive(userId: string) {
  try {
    await prisma.user.update({
      where: { id: userId },
      data: { lastActiveAt: new Date() },
    });
  } catch (error) {
    logger.error('Error updating last active', {
      error: error instanceof Error ? error.message : 'Unknown error',
      userId,
    });
  }
}

/**
 * Check if user is online (has at least one active socket)
 */
export const isUserOnline = (userId: string): boolean => {
  return (onlineUsers.get(userId)?.size ?? 0) > 0;
};

/**
 * Get count of online users
 */
export const getOnlineUserCount = (): number => {
  return onlineUsers.size;
};
