/**
 * Socket.io server instance holder
 * Kept separate from index.ts so helpers can emit without importing the handlers
 */

import { Server } from 'socket.io';

let io: Server | null = null;

export function setSocketIO(server: Server | null): void {
  io = server;
}

/**
 * Get Socket.io server instance
 */
export function getSocketIO(): Server {
  if (!io) {
    throw new Error('Socket.io server not initialized');
  }
  return io;
}

/**
 * Emit an event to every socket of one user (their personal room "user:{id}").
 * Safe to call from helpers/jobs: does nothing when Socket.io isn't running.
 */
export function emitToUser(
  userId: string,
  event: string,
  payload: unknown
): void {
  io?.to(`user:${userId}`).emit(event, payload);
}
