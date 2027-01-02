import { createPolar, errors, webhooks } from '@polar-sh/sdk/2027-01';
import * as v from 'valibot';

import type { PlanEvent } from '../plan';
import { BadSignature, type Billing, type BillingEvent } from './types';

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
  // Not `subscription.canceled`: it only schedules the end, so the site stays
  // live until `subscription.revoked`.
  type: v.picklist([
    // Only for a free trial's start: see `tells`.
    'subscription.created',
    'subscription.active',
    'subscription.past_due',
    'subscription.paused',
    'subscription.resumed',
    'subscription.revoked'
  ]),
  // The subscription as it was when Polar made the event.
  data: v.object({
    id: v.string(),
    status: v.string(),
    created_at: v.string(),
    modified_at: v.nullable(v.string()),
    trial_end: v.optional(v.nullable(v.string())),
    metadata: v.object({ showId: v.string(), ownerId: v.optional(v.string()) })
  })
});
type EventSubscription = v.InferOutput<typeof SubscriptionEvent>['data'];

/**
 * A free trial starts with `subscription.created` alone: `subscription.active`
 * is for a paid one. Any other new subscription may still be `incomplete`,
 * which would read as ended for good, and has an event of its own once paid.
 * The trial's own end needs no event: the plan is active before and after.
 */
const tells = ({ type, data }: v.InferOutput<typeof SubscriptionEvent>) =>
  type !== 'subscription.created' || data.status === 'trialing';

type OfShow = {
  metadata: { showId: string };
  product_id: string;
  status?: (Live | 'paused')[];
  limit: number;
};
/** Polar's subscription calls that the plan is read from. */
export type Subscriptions = {
  get(id: string): Promise<PolarSubscription>;
  /** The newest `limit` of them. */
  list(query: OfShow): Promise<{ items: PolarSubscription[] }>;
  /** All of them, `limit` to a request. */
  iterList(query: OfShow): AsyncIterable<PolarSubscription>;
};
type PolarSubscription = {
  id: string;
  status: string;
  started_at: string | null;
  created_at: string;
  modified_at: string | null;
  trial_end?: string | null;
  cancel_at_period_end?: boolean;
  checkout_id?: string | null;
  metadata?: Record<string, unknown>;
};

/** Statuses that still give the show access. */
const LIVE = ['active', 'trialing', 'past_due'] as const;
type Live = (typeof LIVE)[number];
const isLive = (status: string): status is Live => (LIVE as readonly string[]).includes(status);

const changed = (s: EventSubscription | PolarSubscription) => Date.parse(s.modified_at ?? s.created_at);

/** What a subscription, as it stands, says of the plan. */
export function changesOf(s: PolarSubscription): PlanEvent[] {
  const seen = { subscriptionId: s.id, at: changed(s) };
  if (s.status === 'paused') return [{ type: 'paused', ...seen }];
  if (!isLive(s.status)) return [{ type: 'ended', subscriptionId: s.id }];
  const freeUntil = s.status === 'trialing' && s.trial_end ? { freeUntil: Date.parse(s.trial_end) } : {};
  return [{ type: 'subscribed', ...seen, ...freeUntil }, ...(s.status === 'past_due' ? [{ type: 'payment_failed' as const, ...seen }] : [])];
}

/**
 * Checkout metadata that says a show has one checkout at a time, copied onto
 * the subscription. One without it was sold before that was so, and is never
 * canceled for being a show's second.
 */
const ONLY_ONE = { onlyOne: 'yes' };

/**
 * Webhooks arrive late and out of order, and a show can hold more than one
 * subscription, so an event only says which show to look at: the change is
 * read from Polar's subscriptions as they stand now. The newest one that
 * still gives access is the plan's. With none, it is the newest paused one,
 * which can start to bill again, so that no other is sold meanwhile. With
 * none of those either, the event's has ended.
 *
 * Polar answers from a replica, which can lag behind the event, and it can
 * send an old event again. So the event's own subscription is read from
 * whichever copy Polar changed last, the event's or the lookup's. Each
 * change carries when that was, so that one saved late can't undo a newer.
 *
 * What the event's own subscription has become always comes first. If it no
 * longer gives access it is recorded as ended, whatever else holds: ended ones
 * never come back, so of two deliveries read at different moments, the one
 * committed last can't make a revoked subscription current again. A paused one
 * can come back, so it is recorded as paused. If it does give access, it
 * counts even when the lookup has a newer one that the plan knows is paused
 * or ended by now.
 *
 * Only subscriptions bought by the event's owner count (and ones from
 * before owners were recorded), so a former owner's subscription never
 * becomes the plan of the show they handed over.
 */
async function currentChange(
  subscriptions: Subscriptions,
  productId: string,
  event: EventSubscription
): Promise<BillingEvent> {
  const { id: subscriptionId, metadata: { showId, ownerId } } = event;
  const sameOwner = (s: PolarSubscription) => {
    const bought = s.metadata?.ownerId;
    return typeof bought !== 'string' || ownerId === undefined || bought === ownerId;
  };
  const [found, { items }] = await Promise.all([
    subscriptions.get(subscriptionId),
    subscriptions.list({ metadata: { showId }, product_id: productId, status: [...LIVE, 'paused'], limit: 100 })
  ]);
  const own = changed(found) > changed(event) ? found : { ...found, status: event.status, modified_at: event.modified_at };
  const since = (s: PolarSubscription) => Date.parse(s.started_at ?? s.created_at);
  const newestFirst = [own, ...items.filter((s) => s.id !== own.id && sameOwner(s))].sort((a, b) => since(b) - since(a));
  const current = newestFirst.find((s) => isLive(s.status)) ?? newestFirst.find((s) => s.status === 'paused');
  const changes = [...changesOf(own), ...(current && current !== own ? changesOf(current) : [])];
  const boughtBy = current?.metadata?.ownerId;
  return { showId, ownerId, subscriptionId, changes, ...(typeof boughtBy === 'string' ? { boughtBy } : {}) };
}

/** How long a payment may still be under way once its checkout's time is up. */
const LAST_PAYMENT_MS = 60 * 60_000;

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
    list: (query) => polar.subscriptions.list(query, { timeout: 10 }),
    iterList: (query) => polar.subscriptions.iterList(query, { timeout: 10 })
  };

  return {
    async checkoutSubscription({ showId, ownerId, email, successUrl, cancelUrl, freeDays }) {
      const checkout = await polar.checkouts.create({
        products: [STANDARD_PRODUCT[options.environment]],
        customer_email: email,
        success_url: successUrl,
        return_url: cancelUrl,
        metadata: { showId, ownerId, ...ONLY_ONE },
        // Set here, not on the product, so that only owners who get one are offered it.
        ...(freeDays && { trial_interval: 'day' as const, trial_interval_count: freeDays })
      });
      return { id: checkout.id, url: checkout.url, expiresAt: Date.parse(checkout.expires_at) };
    },

    async setFreeDays({ id }, freeDays) {
      try {
        await polar.checkouts.update(
          id,
          freeDays
            ? { allow_trial: true, trial_interval: 'day', trial_interval_count: freeDays }
            : { allow_trial: false, trial_interval: null, trial_interval_count: null },
          { timeout: 10 }
        );
        return true;
      } catch (error) {
        // Polar refuses to change one that is being paid, or is over.
        if ((await polar.checkouts.get(id, { timeout: 10 })).status !== 'open') return false;
        throw error;
      }
    },

    async checkoutState({ id, expiresAt }) {
      const now = Date.now();
      const longOver = now >= expiresAt + LAST_PAYMENT_MS;
      const unpaid = now < expiresAt ? 'payable' : 'over';
      const maybeBeingPaid = unpaid === 'over' && !longOver ? 'taken' : unpaid;
      try {
        const { status } = await polar.checkouts.get(id, { timeout: 10 });
        if (status === 'succeeded') return 'taken';
        if (status === 'confirmed') return maybeBeingPaid;
        return status === 'open' ? unpaid : 'over';
      } catch (error) {
        // The replica Polar answers from may not have it, so nothing says it wasn't being paid.
        if (error instanceof errors.ResourceNotFound) return maybeBeingPaid;
        if (longOver) return 'over';
        throw error;
      }
    },

    async boughtWith(showId, { id }) {
      const product = STANDARD_PRODUCT[options.environment];
      const { items } = await subscriptions.list({ metadata: { showId }, product_id: product, limit: 100 });
      // The checkout's own subscription_id only names one it upgrades.
      const sold = items.find((s) => s.checkout_id === id);
      return sold ? currentChange(subscriptions, product, v.parse(SubscriptionEvent.entries.data, sold)) : null;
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
        if (error instanceof webhooks.PolarWebhookVerificationError) throw new BadSignature(error.message);
        throw error;
      }
      const parsed = v.safeParse(SubscriptionEvent, event);
      return parsed.success && tells(parsed.output)
        ? currentChange(subscriptions, STANDARD_PRODUCT[options.environment], parsed.output.data)
        : null;
    },

    async portalUrl(subscriptionId, email, returnUrl) {
      // Only the customer gets a session: the portal shows all of their
      // billing, not just this show's. metadata.ownerId doesn't prove who
      // that is: Polar puts a checkout on any existing customer whose email
      // is typed there, unverified. The sign-in email is verified.
      const { customer_id, customer } = await polar.subscriptions.get(subscriptionId);
      if (customer.email?.toLowerCase() !== email.toLowerCase()) return null;
      return (await polar.customerSessions.create({ customer_id, return_url: returnUrl })).customer_portal_url;
    },

    async openSubscriptions(showId) {
      const open: string[] = [];
      // Not `incomplete`: Polar makes a subscription once its first payment is in, and refuses to revoke one that isn't paid.
      const query = { metadata: { showId }, product_id: STANDARD_PRODUCT[options.environment], status: [...LIVE, 'paused' as const], limit: 100 };
      for await (const { id } of subscriptions.iterList(query)) open.push(id);
      return open;
    },

    async readSubscriptions(ids) {
      const found = await Promise.all(ids.map((id) => subscriptions.get(id)));
      return found.map((s) => ({
        id: s.id,
        ownerId: typeof s.metadata?.ownerId === 'string' ? s.metadata.ownerId : undefined,
        boughtAt: Date.parse(s.created_at),
        willBill: (isLive(s.status) || s.status === 'paused') && !s.cancel_at_period_end,
        revocableAsSecond: s.metadata?.onlyOne === ONLY_ONE.onlyOne,
        changes: changesOf(s)
      }));
    },

    async revokeSubscription(subscriptionId) {
      await polar.subscriptions.revoke(subscriptionId, { timeout: 10 });
    }
  };
}
