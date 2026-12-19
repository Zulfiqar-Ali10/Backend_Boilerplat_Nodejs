import express, { Router } from 'express';
import { stripeWebhook } from '../../controller/payment.controller';

const paymentRouter: Router = express.Router();

/**
 * @swagger
 * /payments/webhook/stripe:
 *   post:
 *     tags: [Payments]
 *     summary: Stripe webhook
 *     description: |
 *       Called by Stripe, not by the apps. The `Stripe-Signature` header is verified
 *       with STRIPE_WEBHOOK_SECRET. This path is excluded from the global rate limiter.
 *     responses:
 *       200:
 *         description: Event received
 *       401:
 *         description: Missing or invalid signature
 */
paymentRouter.post('/webhook/stripe', stripeWebhook);

export default paymentRouter;
