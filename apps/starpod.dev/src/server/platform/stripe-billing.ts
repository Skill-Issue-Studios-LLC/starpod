import Stripe from 'stripe';

import type { BillingEvent, Billing } from './types';

const PLAN_CENTS = 1900;

const subscriptionId = (session: Stripe.Checkout.Session) =>
  typeof session.subscription === 'string'
    ? session.subscription
    : (session.subscription?.id ?? '');

function toBillingEvent(event: Stripe.Event): BillingEvent | null {
  switch (event.type) {
    case 'checkout.session.completed': {
      const session = event.data.object;
      const showId = session.metadata?.showId;
      if (!showId || session.payment_status !== 'paid' || session.mode !== 'subscription') {
        return null;
      }
      return {
        type: 'subscription',
        showId,
        change: { type: 'subscribed', stripeSubscriptionId: subscriptionId(session) }
      };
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
