import crypto from 'crypto';
import {
  ExternalServiceError,
  ServiceUnavailableError,
  UnauthorizedError,
} from '../../error-handaler';
import logger from '../../../src/utils/logger';

// =================================
// STRIPE (REST API client - Checkout in the browser)
// =================================

const STRIPE_API_URL = 'https://api.stripe.com/v1';
const WEBHOOK_TOLERANCE_SECONDS = 300;

export type StripeCheckoutSession = {
  id: string;
  object: 'checkout.session';
  url: string | null;
  status: 'open' | 'complete' | 'expired';
  payment_status: 'paid' | 'unpaid' | 'no_payment_required';
  payment_intent: string | null;
  customer: string | null;
  subscription: string | null;
  amount_total: number | null;
  currency: string | null;
  expires_at: number;
  metadata: Record<string, string>;
};

export type StripeRefund = {
  id: string;
  status: string;
  amount: number;
  payment_intent: string | null;
};

export type StripeSubscription = {
  id: string;
  object: 'subscription';
  status:
    | 'active'
    | 'trialing'
    | 'past_due'
    | 'unpaid'
    | 'canceled'
    | 'incomplete'
    | 'incomplete_expired'
    | 'paused';
  customer: string;
  cancel_at_period_end: boolean;
  canceled_at: number | null;
  ended_at: number | null;
  // Older API versions keep the period on the subscription, newer ones on the item
  current_period_start?: number;
  current_period_end?: number;
  items?: {
    data: { current_period_start?: number; current_period_end?: number }[];
  };
  metadata: Record<string, string>;
};

export type StripeInvoice = {
  id: string;
  object: 'invoice';
  customer: string | null;
  amount_paid: number;
  amount_due: number;
  currency: string;
  billing_reason: string | null;
  // Older API versions: invoice.subscription; newer: invoice.parent.subscription_details.subscription
  subscription?: string | null;
  parent?: {
    subscription_details?: { subscription?: string | null } | null;
  } | null;
  payment_intent?: string | null;
  status: string;
};

export type StripeEvent<T = Record<string, any>> = {
  id: string;
  type: string;
  created: number;
  data: { object: T };
};

type Params = Record<string, unknown>;

/**
 * Whether Stripe keys are configured
 */
export function isStripeConfigured(): boolean {
  return Boolean(process.env.STRIPE_SECRET_KEY);
}

/**
 * Encode nested params the way Stripe expects (a[b][0][c]=value)
 */
function encodeParams(
  params: Params,
  prefix = '',
  form = new URLSearchParams()
) {
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    const name = prefix ? `${prefix}[${key}]` : key;

    if (Array.isArray(value)) {
      value.forEach((item, index) => {
        if (item !== null && typeof item === 'object') {
          encodeParams(item as Params, `${name}[${index}]`, form);
        } else {
          form.append(`${name}[${index}]`, String(item));
        }
      });
    } else if (typeof value === 'object') {
      encodeParams(value as Params, name, form);
    } else {
      form.append(name, String(value));
    }
  }
  return form;
}

async function stripeRequest<T>(
  method: 'GET' | 'POST',
  path: string,
  params?: Params,
  idempotencyKey?: string
): Promise<T> {
  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (!secretKey) {
    throw new ServiceUnavailableError('Payments are not configured');
  }

  const body = params ? encodeParams(params).toString() : undefined;
  const url =
    method === 'GET' && body
      ? `${STRIPE_API_URL}${path}?${body}`
      : `${STRIPE_API_URL}${path}`;

  const response = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${secretKey}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      ...(idempotencyKey && { 'Idempotency-Key': idempotencyKey }),
    },
    ...(method === 'POST' && body && { body }),
  });

  const data = (await response.json()) as T & {
    error?: { message?: string; type?: string; code?: string };
  };

  if (!response.ok) {
    logger.error('Stripe API error', {
      path,
      status: response.status,
      type: data.error?.type,
      code: data.error?.code,
      message: data.error?.message,
    });
    throw new ExternalServiceError(
      'Stripe',
      data.error?.message || 'Payment provider request failed'
    );
  }

  return data;
}

// =================================
// CHECKOUT
// =================================

export const stripe = {
  checkout: {
    /**
     * Create a Checkout Session (hosted payment page opened in the browser)
     */
    createSession: (params: Params, idempotencyKey?: string) =>
      stripeRequest<StripeCheckoutSession>(
        'POST',
        '/checkout/sessions',
        params,
        idempotencyKey
      ),

    retrieveSession: (sessionId: string) =>
      stripeRequest<StripeCheckoutSession>(
        'GET',
        `/checkout/sessions/${encodeURIComponent(sessionId)}`
      ),

    /**
     * Expire an open session (e.g. when the user cancels before paying)
     */
    expireSession: (sessionId: string) =>
      stripeRequest<StripeCheckoutSession>(
        'POST',
        `/checkout/sessions/${encodeURIComponent(sessionId)}/expire`
      ),
  },

  refunds: {
    create: (
      params: { payment_intent: string; amount?: number },
      idempotencyKey?: string
    ) =>
      stripeRequest<StripeRefund>('POST', '/refunds', params, idempotencyKey),
  },

  customers: {
    create: (
      params: {
        email: string;
        name?: string;
        metadata?: Record<string, string>;
      },
      idempotencyKey?: string
    ) =>
      stripeRequest<{ id: string }>(
        'POST',
        '/customers',
        params,
        idempotencyKey
      ),
  },

  subscriptions: {
    retrieve: (subscriptionId: string) =>
      stripeRequest<StripeSubscription>(
        'GET',
        `/subscriptions/${encodeURIComponent(subscriptionId)}`
      ),

    /**
     * e.g. { cancel_at_period_end: true } to cancel at the end of the billing period
     */
    update: (subscriptionId: string, params: Params) =>
      stripeRequest<StripeSubscription>(
        'POST',
        `/subscriptions/${encodeURIComponent(subscriptionId)}`,
        params
      ),

    /**
     * Cancel immediately
     */
    cancel: async (subscriptionId: string) => {
      const secretKey = process.env.STRIPE_SECRET_KEY;
      if (!secretKey) {
        throw new ServiceUnavailableError('Payments are not configured');
      }
      const response = await fetch(
        `${STRIPE_API_URL}/subscriptions/${encodeURIComponent(subscriptionId)}`,
        { method: 'DELETE', headers: { Authorization: `Bearer ${secretKey}` } }
      );
      const data = (await response.json()) as StripeSubscription & {
        error?: { message?: string };
      };
      if (!response.ok) {
        throw new ExternalServiceError(
          'Stripe',
          data.error?.message || 'Could not cancel the subscription'
        );
      }
      return data;
    },
  },

  billingPortal: {
    /**
     * Stripe-hosted page to update the card or view invoices
     */
    createSession: (params: { customer: string; return_url: string }) =>
      stripeRequest<{ id: string; url: string }>(
        'POST',
        '/billing_portal/sessions',
        params
      ),
  },
};

/**
 * Billing period of a subscription (works with old and new Stripe API versions)
 */
export function getSubscriptionPeriod(subscription: StripeSubscription) {
  const item = subscription.items?.data?.[0];
  const start = subscription.current_period_start ?? item?.current_period_start;
  const end = subscription.current_period_end ?? item?.current_period_end;
  return {
    start: start ? new Date(start * 1000) : null,
    end: end ? new Date(end * 1000) : null,
  };
}

/**
 * Subscription id of an invoice (works with old and new Stripe API versions)
 */
export function getInvoiceSubscriptionId(
  invoice: StripeInvoice
): string | null {
  return (
    invoice.subscription ??
    invoice.parent?.subscription_details?.subscription ??
    null
  );
}

// =================================
// WEBHOOKS
// =================================

/**
 * Verify the Stripe-Signature header and parse the event
 * https://docs.stripe.com/webhooks#verify-manually
 */
export function constructWebhookEvent(
  rawBody: Buffer | undefined,
  signatureHeader: string | undefined
): StripeEvent {
  const secret = process.env.STRIPE_WEBHOOK_SECRET;
  if (!secret) {
    throw new ServiceUnavailableError(
      'Stripe webhook secret is not configured'
    );
  }
  if (!rawBody || !signatureHeader) {
    throw new UnauthorizedError('Missing Stripe signature');
  }

  const parts = signatureHeader.split(',').map(part => part.split('='));
  const timestamp = parts.find(([key]) => key === 't')?.[1];
  const signatures = parts
    .filter(([key]) => key === 'v1')
    .map(([, value]) => value);

  if (!timestamp || signatures.length === 0) {
    throw new UnauthorizedError('Invalid Stripe signature header');
  }

  const expected = crypto
    .createHmac('sha256', secret)
    .update(`${timestamp}.${rawBody.toString('utf8')}`)
    .digest('hex');

  const isValid = signatures.some(signature => {
    const given = Buffer.from(signature, 'hex');
    const wanted = Buffer.from(expected, 'hex');
    return (
      given.length === wanted.length && crypto.timingSafeEqual(given, wanted)
    );
  });

  if (!isValid) {
    throw new UnauthorizedError('Invalid Stripe signature');
  }

  const age = Math.floor(Date.now() / 1000) - Number(timestamp);
  if (Number.isNaN(age) || age > WEBHOOK_TOLERANCE_SECONDS) {
    throw new UnauthorizedError('Stripe webhook timestamp is too old');
  }

  return JSON.parse(rawBody.toString('utf8')) as StripeEvent;
}

/**
 * Convert a decimal amount (35.00) to Stripe's smallest unit (3500)
 */
export function toStripeAmount(
  amount: number | string | { toString(): string }
): number {
  return Math.round(Number(amount.toString()) * 100);
}
