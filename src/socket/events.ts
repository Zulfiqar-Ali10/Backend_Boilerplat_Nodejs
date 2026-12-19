/**
 * Socket.io Event Constants
 * Centralized event names for Socket.io communication.
 * Naming: "{module}:{action}"
 */

export const SOCKET_EVENTS = {
  // ===================================
  // CONNECTION EVENTS
  // ===================================
  CONNECT: 'connection',
  DISCONNECT: 'disconnect',
  ERROR: 'error',

  // ===================================
  // PRESENCE (Online/Offline Status)
  // ===================================
  PRESENCE_CHECK: 'presence:check', // Client -> server { userIds } / server -> client { online: string[] }

  // ===================================
  // NOTIFICATIONS
  // ===================================
  NOTIFICATION_NEW: 'notification:new', // Server -> user (in-app notification created)
} as const;

// Type for event names
export type SocketEventName =
  (typeof SOCKET_EVENTS)[keyof typeof SOCKET_EVENTS];
