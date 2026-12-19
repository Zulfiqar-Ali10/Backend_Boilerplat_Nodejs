import 'module-alias/register';
import 'dotenv-flow/config';

import compression from 'compression';
import cors from 'cors';
import express, { Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import morgan from 'morgan';
import swaggerUi from 'swagger-ui-express';
import { createServer } from 'http';

import {
  errorMiddleware,
  notFoundHandler,
} from '../packages/error-handaler/error-middleware';
import { swaggerSpec } from './config/swagger';
import healthRouter from './routes/health.router';
import { logger } from './utils/logger';
import v1Router from './routes/v1';
import { closeQueues } from './config/queue';
import { closeWorkers } from './jobs/workers';
import { initializeSocketServer, closeSocketServer } from './socket';
import prisma from '../packages/libs/prisma';

// Initialize Express app
const app = express();

// Configuration
const NODE_ENV = process.env.NODE_ENV || 'development';
const PORT = process.env.APP_PORT || 6001; // Default to 6001 if not set
const BASE_URL = process.env.BASE_URL || `http://localhost:${PORT}/api/v1`;
const STRIPE_WEBHOOK_PATH = '/api/v1/payments/webhook/stripe';

// Trust proxy for production deployments
app.set('trust proxy', 1);

// =================================
// SECURITY MIDDLEWARE
// =================================

if (process.env.ENABLE_HELMET !== 'false') {
  app.use(
    helmet({
      contentSecurityPolicy: false, // Disabled to allow Swagger UI to work
      crossOriginEmbedderPolicy: false,
    })
  );
}

// Rate limiting
if (process.env.ENABLE_RATE_LIMITING !== 'false') {
  const limiter = rateLimit({
    windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS || '900000'), // 15 minutes
    max: parseInt(process.env.RATE_LIMIT_MAX_REQUESTS || '100'),
    message: {
      error: 'Too many requests from this IP, please try again later.',
    },
    standardHeaders: true,
    legacyHeaders: false,
    // Stripe webhooks must never be rate limited
    skip: req => req.originalUrl.startsWith(STRIPE_WEBHOOK_PATH),
  });
  app.use('/api/', limiter);
}

// =================================
// CORS CONFIGURATION
// =================================

// Comma-separated list, e.g. "https://app.example.com,https://admin.example.com"
const corsOrigins = (process.env.CORS_ORIGINS || '')
  .split(',')
  .map(origin => origin.trim().replace(/\/$/, ''))
  .filter(Boolean);

app.use(
  cors({
    origin: (origin, callback) => {
      // Allow requests with no origin (mobile apps, curl, etc.)
      if (!origin) return callback(null, true);

      if (corsOrigins.includes(origin) || NODE_ENV === 'development') {
        return callback(null, true);
      }

      const msg = `The CORS policy for this origin doesn't allow access from the particular origin: ${origin}`;
      return callback(new Error(msg), false);
    },
    credentials: process.env.CORS_CREDENTIALS === 'true',
    allowedHeaders: [
      'Origin',
      'X-Requested-With',
      'Content-Type',
      'Accept',
      'Authorization',
      'X-API-Key',
    ],
    methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
    preflightContinue: false,
    optionsSuccessStatus: 204,
  })
);

// =================================
// GENERAL MIDDLEWARE
// =================================

// Compression middleware
if (process.env.ENABLE_COMPRESSION !== 'false') {
  app.use(compression());
}

// Logging middleware
app.use(
  morgan(NODE_ENV === 'production' ? 'combined' : 'dev', {
    stream: {
      write: (message: string) => {
        logger.info(message.trim());
      },
    },
  })
);

// Body parsing middleware
app.use(
  express.json({
    limit: process.env.MAX_JSON_SIZE || '10mb',
    type: ['application/json', 'text/plain'],
    // Keep the raw body for Stripe webhook signature verification
    verify: (req, _res, buf) => {
      if ((req as Request).originalUrl?.startsWith(STRIPE_WEBHOOK_PATH)) {
        (req as Request).rawBody = buf;
      }
    },
  })
);
app.use(
  express.urlencoded({
    limit: process.env.MAX_JSON_SIZE || '10mb',
    extended: true,
  })
);

// =================================
// API DOCUMENTATION
// =================================

// Set ENABLE_SWAGGER=false to hide the docs (e.g. in production)
if (process.env.ENABLE_SWAGGER !== 'false') {
  app.use(
    '/api-docs',
    swaggerUi.serve,
    swaggerUi.setup(swaggerSpec, {
      explorer: true,
      customSiteTitle: `${process.env.APP_NAME || 'API'} Documentation`,
      swaggerOptions: {
        docExpansion: 'none', // Collapse all endpoints by default
        persistAuthorization: true, // Keep authorization even after page reload
        displayRequestDuration: true, // Show request duration
        filter: true, // Enable search filter
        tryItOutEnabled: true,
      },
    })
  );
  app.get('/api-docs.json', (req: Request, res: Response) => {
    res.json(swaggerSpec);
  });
}

// =================================
// HEALTH CHECK & METRICS
// =================================

// Basic health check
app.get('/', (req: Request, res: Response) => {
  res.json({
    name: process.env.APP_NAME,
    version: process.env.APP_VERSION || '1.0.0',
    environment: NODE_ENV,
    status: 'healthy',
    timestamp: new Date().toISOString(),
  });
});

// =================================
// ROUTES
// =================================

app.use('/health', healthRouter);
app.use('/api/v1', v1Router);

// =================================
// ERROR HANDLING
// =================================

// Handle 404 for unmatched routes
app.use(notFoundHandler);

// Global error handling middleware (must be last)
app.use(errorMiddleware);

// =================================
// SERVER STARTUP
// =================================

// Create HTTP server from Express app
const httpServer = createServer(app);

// Initialize Socket.io
initializeSocketServer(httpServer)
  .then(() => {
    logger.info('💬 Socket.io server initialized');
  })
  .catch(error => {
    logger.error('Failed to initialize Socket.io:', error);
  });

// Start HTTP server
const server = httpServer.listen(PORT, async () => {
  logger.info(`🚀 Server listening at ${BASE_URL}`);
  logger.info(`📚 Swagger docs available at ${process.env.SWAGGER_URL}`);
  logger.info(`🌍 Environment: ${NODE_ENV}`);
  logger.info(`🔧 Process ID: ${process.pid}`);

  // Schedule repeatable BullMQ jobs here (see docs/AI-DEVELOPMENT-GUIDE.md → Background Jobs)

  if (NODE_ENV === 'development') {
    logger.info(`🔍 Health check: http://localhost:${PORT}/health`);
    logger.info(`📊 API base URL: ${BASE_URL}`);
  }
});

// =================================
// ERROR HANDLING & GRACEFUL SHUTDOWN
// =================================

// Handle server errors
server.on('error', (error: NodeJS.ErrnoException) => {
  if (error.syscall !== 'listen') {
    throw error;
  }

  const bind = typeof PORT === 'string' ? 'Pipe ' + PORT : 'Port ' + PORT;

  switch (error.code) {
    case 'EACCES':
      logger.error(`${bind} requires elevated privileges`);
      process.exit(1);
      break;
    case 'EADDRINUSE':
      logger.error(`${bind} is already in use`);
      process.exit(1);
      break;
    default:
      throw error;
  }
});

// Graceful shutdown handlers
const gracefulShutdown = async (signal: string) => {
  logger.info(`${signal} received, shutting down gracefully`);

  server.close(async err => {
    if (err) {
      logger.error('Error during server shutdown:', err);
      process.exit(1);
    }

    logger.info('HTTP server closed');

    try {
      // Close Socket.io server
      await closeSocketServer();
      logger.info('Socket.io server closed');

      // Close BullMQ workers and queues
      await closeWorkers();
      await closeQueues();
      logger.info('BullMQ workers and queues closed');

      // Close database connections
      await prisma.$disconnect();
      logger.info('Database connections closed');

      process.exit(0);
    } catch (error) {
      logger.error('Error during graceful shutdown:', error);
      process.exit(1);
    }
  });

  // Force close after timeout
  setTimeout(() => {
    logger.error(
      'Could not close connections in time, forcefully shutting down'
    );
    process.exit(1);
  }, 10000);
};

// Handle uncaught exceptions
process.on('uncaughtException', (error: Error) => {
  logger.error('Uncaught Exception:', error);
  gracefulShutdown('UNCAUGHT_EXCEPTION');
});

// Handle unhandled promise rejections
process.on(
  'unhandledRejection',
  (reason: unknown, promise: Promise<unknown>) => {
    logger.error('Unhandled Rejection at:', promise, 'reason:', reason);
    gracefulShutdown('UNHANDLED_REJECTION');
  }
);

// Export for testing
export default app;
export { server };
