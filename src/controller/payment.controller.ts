import { Request, Response } from 'express';
import { asyncHandler } from '../../packages/error-handaler/error-middleware';
import { constructWebhookEvent } from '../../packages/libs/stripe';
import logger from '../utils/logger';

// =================================
// STRIPE WEBHOOK
// =================================

/**
 * POST /payments/webhook/stripe
 * Stripe → server notifications. The signature is verified against the raw body
 * (captured in server.ts for STRIPE_WEBHOOK_PATH).
 *
 * Keep handlers idempotent: Stripe may deliver the same event more than once.
 */
export const stripeWebhook = asyncHandler(
  async (req: Request, res: Response) => {
    const event = constructWebhookEvent(
      req.rawBody,
      req.headers['stripe-signature'] as string | undefined
    );

    logger.info('Stripe webhook received', { id: event.id, type: event.type });

    switch (event.type) {
      // Add the events your project uses, e.g.:
      // case 'checkout.session.completed':
      //   await handleCheckoutPaid(event.data.object as StripeCheckoutSession);
      //   break;
      default:
        // Not used - acknowledged so Stripe stops retrying
        break;
    }

    // Stripe only needs a 2xx
    res.status(200).json({ received: true });
  }
);
