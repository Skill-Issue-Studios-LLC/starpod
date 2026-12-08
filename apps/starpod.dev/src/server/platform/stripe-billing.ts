import Stripe from 'stripe';

import * as v from 'valibot';

import { ContactSchema } from '../model';
import type { BillingEvent, Billing, Contact } from './types';

const PLAN_CENTS = 1900;

// Stripe caps a metadata value at 500 characters, so the registrant travels
// as one key per field.
const PREFIX = 'registrant_';

export const registrantMetadata = (contact: Contact): Record<string, string> =>
  Object.fromEntries(Object.entries(contact).map(([key, value]) => [`${PREFIX}${key}`, value]));

export function registrantFrom(metadata: Record<string, string> | null): Contact | null {
  const fields = Object.entries(metadata ?? {})
    .filter(([key]) => key.startsWith(PREFIX))
    .map(([key, value]) => [key.slice(PREFIX.length), value]);
  const parsed = v.safeParse(ContactSchema, Object.fromEntries(fields));
  return parsed.success ? parsed.output : null;
}

const paymentId = (session: Stripe.Checkout.Session) =>
  typeof session.payment_intent === 'string'
    ? session.payment_intent
    : (session.payment_intent?.id ?? '');

const subscriptionId = (session: Stripe.Checkout.Session) =>
  typeof session.subscription === 'string'
    ? session.subscription
    : (session.subscription?.id ?? '');

function toBillingEvent(event: Stripe.Event): BillingEvent | null {
  switch (event.type) {
    case 'checkout.session.completed': {
      const session = event.data.object;
      const showId = session.metadata?.showId;
      if (!showId || session.payment_status !== 'paid') {
        return null;
      }
      if (session.mode === 'subscription') {
        return {
          type: 'subscription',
          showId,
          change: { type: 'subscribed', stripeSubscriptionId: subscriptionId(session) }
        };
      }
      const domain = session.metadata?.domain;
      const contact = registrantFrom(session.metadata);
      return domain && contact
        ? { type: 'domain_paid', showId, domain, paymentId: paymentId(session), contact }
        : null;
    }
    case 'customer.subscription.updated': {
      const subscription = event.data.object;
      const showId = subscription.metadata.showId;
      if (!showId) return null;
      if (subscription.status === 'past_due' || subscription.status === 'unpaid') {
        return { type: 'subscription', showId, change: { type: 'payment_failed' } };
      }
      return subscription.status === 'active'
        ? { type: 'subscription', showId, change: { type: 'payment_recovered' } }
        : null;
    }
    case 'customer.subscription.deleted': {
      const showId = event.data.object.metadata.showId;
      return showId ? { type: 'subscription', showId, change: { type: 'canceled' } } : null;
    }
    default:
      return null;
  }
}

export function stripeBilling(secretKey: string, webhookSecret: string): Billing {
  const stripe = new Stripe(secretKey);
  const checkoutUrl = (session: Stripe.Checkout.Session) => {
    if (!session.url) throw new Error('Stripe returned a checkout session without a url');
    return { id: session.id, url: session.url };
  };

  return {
    async checkoutSubscription({ showId, email, successUrl, cancelUrl }) {
      return checkoutUrl(
        await stripe.checkout.sessions.create({
          mode: 'subscription',
          customer_email: email,
          success_url: successUrl,
          cancel_url: cancelUrl,
          metadata: { showId },
          subscription_data: { metadata: { showId } },
          line_items: [
            {
              quantity: 1,
              price_data: {
                currency: 'usd',
                unit_amount: PLAN_CENTS,
                recurring: { interval: 'month' },
                product_data: { name: 'Starpod Standard' }
              }
            }
          ]
        })
      );
    },

    async checkoutDomain({ showId, domain, price, email, contact, successUrl, cancelUrl }) {
      return checkoutUrl(
        await stripe.checkout.sessions.create({
          mode: 'payment',
          customer_email: email,
          success_url: successUrl,
          cancel_url: cancelUrl,
          // The registrant, collected in the app: the domain is registered to them.
          metadata: { showId, domain, ...registrantMetadata(contact) },
          line_items: [
            {
              quantity: 1,
              price_data: {
                currency: 'usd',
                unit_amount: Math.round(price * 100),
                product_data: { name: `${domain}, registered for one year` }
              }
            }
          ]
        })
      );
    },

    async refund(paymentId) {
      await stripe.refunds.create({ payment_intent: paymentId }, { idempotencyKey: `refund-${paymentId}` });
    },

    async parseWebhook(request) {
      const event = await stripe.webhooks.constructEventAsync(
        await request.text(),
        request.headers.get('stripe-signature') ?? '',
        webhookSecret
      );
      return toBillingEvent(event);
    },

    async portalUrl(stripeSubscriptionId, returnUrl) {
      const subscription = await stripe.subscriptions.retrieve(stripeSubscriptionId);
      const customer =
        typeof subscription.customer === 'string' ? subscription.customer : subscription.customer.id;
      return (await stripe.billingPortal.sessions.create({ customer, return_url: returnUrl })).url;
    }
  };
}
