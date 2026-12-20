import { createPolar, webhooks } from '@polar-sh/sdk/2026-10';
import * as v from 'valibot';

import type { PlanEvent } from '../plan';
import type { Billing, BillingEvent } from './types';

/**
 * Polar is the merchant of record: it sells Standard to the show, and
 * collects and files the sales tax and VAT. Standard is one product in the
 * Polar organization; checkout metadata names the show and the owner who
 * bought it, and is copied onto the subscription, so each subscription
 * event says whose plan it is, and for which owner.
 *
 * The SDK checks the signature but not the payload's shape, so the fields
 * read here are parsed.
 */
const SubscriptionEvent = v.object({
  type: v.picklist(['subscription.active', 'subscription.past_due', 'subscription.revoked']),
  data: v.object({ id: v.string(), metadata: v.object({ showId: v.string(), ownerId: v.optional(v.string()) }) })
});

export function toBillingEvent(payload: unknown): BillingEvent | null {
  const parsed = v.safeParse(SubscriptionEvent, payload);
  if (!parsed.success) return null;
  const { type, data } = parsed.output;
  const change: PlanEvent =
    // Sent when a subscription starts, and again when a late payment recovers it.
    type === 'subscription.active'
      ? { type: 'subscribed', subscriptionId: data.id }
      : type === 'subscription.past_due'
        ? { type: 'payment_failed', subscriptionId: data.id }
        : // Access ends: at the end of a canceled period, or when retries run out.
          // `subscription.canceled` only schedules that, so the site stays live until then.
          { type: 'ended', subscriptionId: data.id };
  return { showId: data.metadata.showId, ownerId: data.metadata.ownerId, subscriptionId: data.id, changes: [change] };
}

/** Polar's subscription calls that the plan is read from. */
export type Subscriptions = {
  get(id: string): Promise<PolarSubscription>;
  list(query: {
    metadata: { showId: string };
    product_id: string;
    status: Live[];
    limit: number;
  }): Promise<{ items: PolarSubscription[] }>;
};
type PolarSubscription = {
  id: string;
  status: string;
  started_at: string | null;
  created_at: string;
  metadata?: Record<string, unknown>;
};

/** Statuses that still give the show access. */
const LIVE = ['active', 'trialing', 'past_due'] as const;
type Live = (typeof LIVE)[number];
const isLive = (status: string): status is Live => (LIVE as readonly string[]).includes(status);

/**
 * Webhooks arrive late and out of order, and a show can hold more than one
 * subscription, so an event only says which show to look at: the change is
 * read from Polar's subscriptions as they stand now. The newest one that
 * still gives access is the plan's; with none, the event's has ended.
 *
 * An event's own subscription that no longer gives access is recorded as
 * ended first, whatever else holds: ended ones never come back, so of two
 * deliveries read at different moments, the one committed last can't make
 * a revoked subscription current again.
 *
 * Only subscriptions bought by the event's owner count (and ones from
 * before owners were recorded), so a former owner's subscription never
 * becomes the plan of the show they handed over.
 */
export async function currentChange(
  subscriptions: Subscriptions,
  productId: string,
  event: BillingEvent
): Promise<BillingEvent> {
  const { showId, ownerId, subscriptionId } = event;
  const sameOwner = (s: PolarSubscription) => {
    const bought = s.metadata?.ownerId;
    return typeof bought !== 'string' || ownerId === undefined || bought === ownerId;
  };
  const [own, { items }] = await Promise.all([
    subscriptions.get(subscriptionId),
    subscriptions.list({ metadata: { showId }, product_id: productId, status: [...LIVE], limit: 100 })
  ]);
  const since = (s: PolarSubscription) => Date.parse(s.started_at ?? s.created_at);
  const newest = [own, ...items.filter((s) => s.id !== own.id && sameOwner(s))]
    .filter((s) => isLive(s.status))
    .sort((a, b) => since(b) - since(a))[0];
  const changes: PlanEvent[] = isLive(own.status) ? [] : [{ type: 'ended', subscriptionId }];
  if (newest) {
    changes.push({ type: 'subscribed', subscriptionId: newest.id });
    if (newest.status === 'past_due') changes.push({ type: 'payment_failed', subscriptionId: newest.id });
  }
  return { ...event, changes };
}

/** "Starpod Standard", $19 a month, in Skill Issue Studios' Polar organizations. */
const STANDARD_PRODUCT = {
  production: '8a6c1b3c-b393-4660-b0e1-6a0111329e72',
  sandbox: '1a9ddff0-7549-49ab-9f69-843917f83fca'
} as const;

export function polarBilling(options: {
  accessToken: string;
  webhookSecret: string;
  environment: 'sandbox' | 'production';
  /** Polar's subscription calls; tests pass their own. */
  subscriptions?: Subscriptions;
}): Billing {
  const polar = createPolar({ accessToken: options.accessToken, environment: options.environment });
  const subscriptions: Subscriptions = options.subscriptions ?? {
    get: (id) => polar.subscriptions.get(id, { timeout: 10 }),
    list: (query) => polar.subscriptions.list(query, { timeout: 10 })
  };

  return {
    async checkoutSubscription({ showId, ownerId, email, successUrl, cancelUrl }) {
      const checkout = await polar.checkouts.create({
        products: [STANDARD_PRODUCT[options.environment]],
        customer_email: email,
        success_url: successUrl,
        return_url: cancelUrl,
        metadata: { showId, ownerId }
      });
      return { id: checkout.id, url: checkout.url };
    },

    async parseWebhook(request) {
      let event: unknown;
      try {
        event = await webhooks.validateEvent(
          new Uint8Array(await request.arrayBuffer()),
          Object.fromEntries(request.headers),
          options.webhookSecret
        );
      } catch (error) {
        // A signed event of a type this SDK does not know yet is not ours to handle.
        if (error instanceof webhooks.PolarWebhookUnknownTypeError) return null;
        throw error;
      }
      const parsed = toBillingEvent(event);
      return parsed && currentChange(subscriptions, STANDARD_PRODUCT[options.environment], parsed);
    },

    async portalUrl(subscriptionId, owner, returnUrl) {
      // Only whoever bought it gets a session: the portal shows all of that
      // customer's billing, not just this show's. The email is compared only
      // for want of an owner, as a customer can change theirs at Polar.
      const { customer_id, customer, metadata } = await polar.subscriptions.get(subscriptionId);
      const theirs =
        typeof metadata.ownerId === 'string'
          ? metadata.ownerId === owner.id
          : customer.email?.toLowerCase() === owner.email.toLowerCase();
      if (!theirs) return null;
      return (await polar.customerSessions.create({ customer_id, return_url: returnUrl })).customer_portal_url;
    },

    async revokeSubscription(subscriptionId) {
      await polar.subscriptions.revoke(subscriptionId, { timeout: 10 });
    }
  };
}
