import { createHmac } from 'node:crypto';

import { describe, expect, test } from 'vitest';

import type { Plan } from '../src/server/model';
import { nextPlan } from '../src/server/plan';
import { polarBilling, type Subscriptions } from '../src/server/platform/polar-billing';
import { BadSignature } from '../src/server/platform/types';

// Polar's webhooks, signed the way Polar signs them (Standard Webhooks:
// HMAC-SHA256 of "<id>.<timestamp>.<body>" with the secret's base64 key).
const secret = `whsec_${Buffer.from('a test signing key').toString('base64')}`;

// Polar's subscriptions as they stand, which each event is read against.
type Held = {
  id: string;
  status: string;
  started_at: string;
  created_at: string;
  modified_at: string | null;
  metadata?: Record<string, string>;
};
let held: Held[] = [];
const hold = (id: string, status: string, started: string, metadata?: Record<string, string>) =>
  held.push({ id, status, started_at: started, created_at: started, modified_at: null, metadata });
/** Polar's lookup has the subscription's new status, since `at`. */
const becomes = (of: Held, status: string, at: string) => Object.assign(of, { status, modified_at: at });
const subscriptions: Subscriptions = {
  get: async (id) => held.find((s) => s.id === id)!,
  list: async ({ status }) => ({ items: held.filter((s) => (status as string[]).includes(s.status)) })
};
const billing = polarBilling({ accessToken: 'unused', webhookSecret: secret, environment: 'sandbox', subscriptions });

function delivery(payload: object, signingSecret = secret) {
  const body = JSON.stringify(payload);
  const id = 'msg_1';
  const timestamp = Math.floor(Date.now() / 1000);
  const key = Buffer.from(signingSecret.slice('whsec_'.length), 'base64');
  const signature = createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64');
  return new Request('http://localhost/api/billing/webhook', {
    method: 'POST',
    headers: { 'webhook-id': id, 'webhook-timestamp': String(timestamp), 'webhook-signature': `v1,${signature}` },
    body
  });
}

const STATUS: Record<string, string> = {
  'subscription.past_due': 'past_due',
  'subscription.paused': 'paused',
  'subscription.revoked': 'canceled'
};
/** An event with its copy of the subscription, as it was when Polar changed it at `at`. */
const subscription = (type: string, metadata: object = { showId: 's1' }, id = 'sub_1', at = '2026-12-10T00:00:00Z') => ({
  type,
  timestamp: at,
  data: {
    id,
    status: STATUS[type] ?? 'active',
    created_at: '2026-11-01T00:00:00Z',
    modified_at: at,
    customer_id: 'cus_1',
    metadata
  }
});

test('a paid, failed or ended subscription moves that show’s plan', async () => {
  held = [];
  hold('sub_1', 'active', '2026-12-01T00:00:00Z');
  expect(await billing.parseWebhook(delivery(subscription('subscription.active')))).toEqual({
    showId: 's1',
    subscriptionId: 'sub_1',
    changes: [{ type: 'subscribed', subscriptionId: 'sub_1' }]
  });
  held[0].status = 'past_due';
  expect(await billing.parseWebhook(delivery(subscription('subscription.past_due')))).toEqual({
    showId: 's1',
    subscriptionId: 'sub_1',
    changes: [
      { type: 'subscribed', subscriptionId: 'sub_1' },
      { type: 'payment_failed', subscriptionId: 'sub_1' }
    ]
  });
  held[0].status = 'canceled';
  expect(await billing.parseWebhook(delivery(subscription('subscription.revoked')))).toEqual({
    showId: 's1',
    subscriptionId: 'sub_1',
    changes: [{ type: 'ended', subscriptionId: 'sub_1' }]
  });
});

test('an event is read against Polar now, so a late one cannot undo a later subscription', async () => {
  held = [];
  hold('sub_old', 'active', '2026-11-01T00:00:00Z');
  becomes(held[0], 'canceled', '2026-11-20T00:00:00Z');
  hold('sub_new', 'active', '2026-12-01T00:00:00Z');
  const activated = () => delivery(subscription('subscription.active', undefined, 'sub_old', '2026-11-01T00:00:00Z'));
  // The old subscription's activation, delivered late: the new one is the plan's.
  expect(await billing.parseWebhook(activated())).toEqual({
    showId: 's1',
    subscriptionId: 'sub_old',
    changes: [
      { type: 'ended', subscriptionId: 'sub_old' },
      { type: 'subscribed', subscriptionId: 'sub_new' }
    ]
  });
  // Both paid for a while: the old one ending leaves the show on the new one.
  held[0].status = 'active';
  expect(await billing.parseWebhook(activated())).toEqual({
    showId: 's1',
    subscriptionId: 'sub_old',
    changes: [{ type: 'subscribed', subscriptionId: 'sub_new' }]
  });
  held[0].status = 'canceled';
  expect(await billing.parseWebhook(delivery(subscription('subscription.revoked', undefined, 'sub_old')))).toEqual({
    showId: 's1',
    subscriptionId: 'sub_old',
    changes: [
      { type: 'ended', subscriptionId: 'sub_old' },
      { type: 'subscribed', subscriptionId: 'sub_new' }
    ]
  });
  // An activation delivered after its own revocation ends the plan, as Polar has it.
  held = [];
  hold('sub_gone', 'active', '2026-12-01T00:00:00Z');
  becomes(held[0], 'canceled', '2026-12-05T00:00:00Z');
  const late = subscription('subscription.active', undefined, 'sub_gone', '2026-12-01T00:00:00Z');
  expect(await billing.parseWebhook(delivery(late))).toEqual({
    showId: 's1',
    subscriptionId: 'sub_gone',
    changes: [{ type: 'ended', subscriptionId: 'sub_gone' }]
  });
});

test('a subscription Polar says has ended is ended, though a lookup that lags still shows it active', async () => {
  held = [];
  hold('sub_1', 'active', '2026-12-01T00:00:00Z');
  const revoked = () => billing.parseWebhook(delivery(subscription('subscription.revoked')));
  expect(await revoked()).toMatchObject({ changes: [{ type: 'ended', subscriptionId: 'sub_1' }] });
  // Another one, still paid for, stays the plan's, even if the ended one is newer.
  hold('sub_0', 'active', '2026-11-01T00:00:00Z');
  expect(await revoked()).toMatchObject({
    changes: [
      { type: 'ended', subscriptionId: 'sub_1' },
      { type: 'subscribed', subscriptionId: 'sub_0' }
    ]
  });
});

describe('a subscription that fails to pay, recovers, pauses, resumes and ends', () => {
  const HISTORY = [
    { type: 'subscription.active', status: 'active', at: '2026-11-01T00:00:00Z', plan: 'active' },
    { type: 'subscription.past_due', status: 'past_due', at: '2026-12-01T00:00:00Z', plan: 'past_due' },
    { type: 'subscription.active', status: 'active', at: '2026-12-02T00:00:00Z', plan: 'active' },
    { type: 'subscription.paused', status: 'paused', at: '2027-01-01T00:00:00Z', plan: 'paused' },
    { type: 'subscription.resumed', status: 'active', at: '2027-02-01T00:00:00Z', plan: 'active' },
    { type: 'subscription.revoked', status: 'canceled', at: '2027-03-01T00:00:00Z', plan: 'canceled' }
  ] as const;
  /** The plan after event `i` arrives while Polar's lookup answers as of event `known`. */
  const deliver = async (plan: Plan, i: number, known: number) => {
    held = [];
    hold('sub_1', HISTORY[0].status, HISTORY[0].at);
    if (known > 0) becomes(held[0], HISTORY[known].status, HISTORY[known].at);
    const event = await billing.parseWebhook(delivery(subscription(HISTORY[i].type, undefined, 'sub_1', HISTORY[i].at)));
    return event!.changes.reduce(nextPlan, plan);
  };
  const arrivals = HISTORY.flatMap((_, i) => HISTORY.map((_, known) => ({ i, known })));

  test.each(arrivals.filter(({ i, known }) => known <= i))(
    'event $i moves the plan, though the lookup is still at event $known',
    async ({ i, known }) => {
      let plan: Plan = { state: 'trial' };
      for (let before = 0; before < i; before++) plan = await deliver(plan, before, before);
      expect((await deliver(plan, i, known)).state).toBe(HISTORY[i].plan);
    }
  );

  test.each(arrivals.filter(({ i, known }) => known > i))(
    'event $i, sent again after event $known, changes nothing',
    async ({ i, known }) => {
      let plan: Plan = { state: 'trial' };
      for (let before = 0; before <= known; before++) plan = await deliver(plan, before, before);
      expect(await deliver(plan, i, known)).toEqual(plan);
    }
  );
});

test('a cancellation waits for the period to end; other events and other products are ignored', async () => {
  expect(await billing.parseWebhook(delivery(subscription('subscription.canceled')))).toBeNull();
  expect(await billing.parseWebhook(delivery({ type: 'order.paid', data: { id: 'ord_1', metadata: {} } }))).toBeNull();
  expect(await billing.parseWebhook(delivery(subscription('subscription.active', {})))).toBeNull();
  expect(await billing.parseWebhook(delivery({ type: 'some.future_event', data: {} }))).toBeNull();
});

test('a request not signed with our secret is refused', async () => {
  const forged = `whsec_${Buffer.from('someone else').toString('base64')}`;
  await expect(billing.parseWebhook(delivery(subscription('subscription.active'), forged))).rejects.toThrow(BadSignature);
});

test('a signed event Polar can’t be asked about fails as itself, not as a bad signature', async () => {
  const down = polarBilling({
    accessToken: 'unused',
    webhookSecret: secret,
    environment: 'sandbox',
    subscriptions: { ...subscriptions, get: () => Promise.reject(new Error('Polar is down')) }
  });
  const failure = await down.parseWebhook(delivery(subscription('subscription.active'))).catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(Error);
  expect(failure).not.toBeInstanceOf(BadSignature);
});

test('two deliveries read at different moments leave a show canceled once both subscriptions are revoked', async () => {
  held = [];
  hold('sub_old', 'active', '2026-11-01T00:00:00Z');
  hold('sub_new', 'active', '2026-12-01T00:00:00Z');
  // A reads while both are live, then waits to commit.
  const a = (await billing.parseWebhook(delivery(subscription('subscription.active', undefined, 'sub_new'))))!;
  // Polar revokes the new one; B reads and commits first.
  becomes(held[1], 'canceled', '2026-12-10T00:00:00Z');
  const b = (await billing.parseWebhook(delivery(subscription('subscription.revoked', undefined, 'sub_new'))))!;
  // Polar revokes the old one; C reads.
  becomes(held[0], 'canceled', '2026-12-10T00:00:00Z');
  const c = (await billing.parseWebhook(delivery(subscription('subscription.revoked', undefined, 'sub_old'))))!;
  const start = { state: 'active', subscriptionId: 'sub_new' } as const;
  for (const order of [[a, b, c], [a, c, b], [b, a, c], [b, c, a], [c, a, b], [c, b, a]]) {
    const plan = order.flatMap((event) => event.changes).reduce(nextPlan, start);
    expect(plan.state).toBe('canceled');
  }
});

test('only the event owner’s subscriptions count toward the plan', async () => {
  held = [];
  // A former owner's subscription, still live, newer than the new owner's.
  hold('sub_mine', 'active', '2026-12-01T00:00:00Z', { showId: 's1', ownerId: 'u2' });
  hold('sub_theirs', 'active', '2026-12-05T00:00:00Z', { showId: 's1', ownerId: 'u1' });
  expect(
    await billing.parseWebhook(delivery(subscription('subscription.active', { showId: 's1', ownerId: 'u2' }, 'sub_mine')))
  ).toEqual({
    showId: 's1',
    ownerId: 'u2',
    subscriptionId: 'sub_mine',
    boughtBy: 'u2',
    changes: [{ type: 'subscribed', subscriptionId: 'sub_mine' }]
  });
});
