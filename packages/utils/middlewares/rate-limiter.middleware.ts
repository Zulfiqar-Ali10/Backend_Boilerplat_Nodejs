import rateLimit, { Options } from 'express-rate-limit';
import { RateLimitError } from '../../error-handaler';

/**
 * Create a rate limiter that answers with the standard error response (429).
 *
 * The default store is in-memory (per server instance). With more than one
 * instance, plug in a Redis store (e.g. `rate-limit-redis`).
 */
export const createRateLimiter = (
  options: Partial<Options> & { windowMs: number; limit: number }
) =>
  rateLimit({
    standardHeaders: true,
    legacyHeaders: false,
    handler: (req, res, next, opts) => {
      next(
        new RateLimitError('Too many requests, please try again later', {
          retryAfterSeconds: Math.ceil(opts.windowMs / 1000),
        })
      );
    },
    ...options,
  });

/**
 * Sensitive auth endpoints (login, register, OTP, password reset):
 * 10 requests per 15 minutes per IP
 */
export const authRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  limit: parseInt(process.env.AUTH_RATE_LIMIT_MAX || '10', 10),
});
