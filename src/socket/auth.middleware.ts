/**
 * Socket.io Authentication Middleware
 * Validates JWT token from Socket.io handshake
 */

import { Socket } from 'socket.io';
import { UserStatus } from '@prisma/client';
import { verifyAccessToken } from '../../packages/utils/helpers/jwt.helper';
import { validateSession } from '../../packages/utils/helpers/session.helper';
import prisma from '../../packages/libs/prisma';
import { logger } from '../utils/logger';

/**
 * Authenticate Socket.io connection using JWT
 */
export const authenticateSocket = async (
  socket: Socket,
  next: (err?: Error) => void
) => {
  try {
    // Get token from handshake auth or query
    const token =
      socket.handshake.auth.token ||
      socket.handshake.headers.authorization?.replace('Bearer ', '') ||
      socket.handshake.query.token;

    if (!token) {
      logger.warn('Socket connection attempted without token', {
        socketId: socket.id,
        ip: socket.handshake.address,
      });
      return next(new Error('Authentication token required'));
    }

    // Clean token (remove extra quotes or whitespace)
    const cleanToken = (token as string).trim().replace(/^["']|["']$/g, '');

    // Verify JWT token
    const decoded = verifyAccessToken(cleanToken);

    if (!decoded || !decoded.userId) {
      return next(new Error('Invalid access token'));
    }

    // Session must still exist (not logged out / password changed)
    const session = await validateSession(decoded.sessionId);
    if (session.token !== cleanToken) {
      return next(new Error('Token session mismatch'));
    }

    const user = await prisma.user.findUnique({
      where: { id: decoded.userId },
      select: { status: true, isDeleted: true },
    });
    if (!user || user.isDeleted || user.status !== UserStatus.ACTIVE) {
      return next(new Error('Account is not active'));
    }

    // Attach user data to socket
    socket.data.user = {
      id: decoded.userId,
      email: decoded.email,
    };

    logger.info('Socket authenticated', {
      socketId: socket.id,
      userId: decoded.userId,
    });

    next();
  } catch (error) {
    logger.error('Socket authentication error', {
      error: error instanceof Error ? error.message : 'Unknown error',
      socketId: socket.id,
    });
    next(new Error('Authentication failed'));
  }
};
