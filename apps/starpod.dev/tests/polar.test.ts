import { createHmac } from 'node:crypto';

import { expect, test } from 'vitest';

import type { Plan } from '../src/server/model';
import { polarBilling, type Subscriptions } from '../src/server/platform/polar-billing';
import { BadSignature } from '../src/server/platform/types';

// Polar's webhooks, signed the way Polar signs them (Standard Webhooks:
// HMAC-SHA256 of "<id>.<timestamp>.<body>" with the secret's base64 key).
const secret = `whsec_${Buffer.from('a test signing key').toString('base64')}`;

// Polar's subscriptions as they stand, which each event is read against.
type Held = { id: string; status: string; started_at: string; created_at: string; metadata?: Record<string, string> };
let held: Held[] = [];
const hold = (id: string, status: string, started: string, metadata?: Record<string, string>) =>
  held.push({ id, status, started_at: started, created_at: started, metadata });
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

const subscription = (type: string, metadata: object = { showId: 's1' }, id = 'sub_1') => ({
  type,
  timestamp: new Date().toISOString(),
  data: { id, status: 'active', customer_id: 'cus_1', metadata }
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
  hold('sub_old', 'canceled', '2026-11-01T00:00:00Z');
  hold('sub_new', 'active', '2026-12-01T00:00:00Z');
  // The old subscription's activation, delivered late: the new one is the plan's.
  expect(await billing.parseWebhook(delivery(subscription('subscription.active', undefined, 'sub_old')))).toEqual({
    showId: 's1',
    subscriptionId: 'sub_old',
    changes: [
      { type: 'ended', subscriptionId: 'sub_old' },
      { type: 'subscribed', subscriptionId: 'sub_new' }
    ]
  });
  // Both paid for a while: the old one ending leaves the show on the new one.
  held[0].status = 'active';
  expect(await billing.parseWebhook(delivery(subscription('subscription.active', undefined, 'sub_old')))).toEqual({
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
  hold('sub_gone', 'canceled', '2026-12-01T00:00:00Z');
  expect(await billing.parseWebhook(delivery(subscription('subscription.active', undefined, 'sub_gone')))).toEqual({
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

test('a paused subscription takes the plan with it until it resumes', async () => {
  const { canGoLive, nextPlan } = await import('../src/server/plan');
  let plan: Plan = { state: 'active', subscriptionId: 'sub_1' };
  const deliver = async (type: string) => {
    plan = (await billing.parseWebhook(delivery(subscription(type))))!.changes.reduce(nextPlan, plan);
  };
  held = [];
  hold('sub_1', 'paused', '2026-12-01T00:00:00Z');
  await deliver('subscription.paused');
  expect(plan).toEqual({ state: 'paused', subscriptionId: 'sub_1' });
  expect(canGoLive(plan)).toBe(false);
  // A pause starts a paid period after the last activation, so this lookup lags behind the event.
  await deliver('subscription.resumed');
  expect(plan).toEqual({ state: 'active', subscriptionId: 'sub_1' });
  await deliver('subscription.paused');
  held[0].status = 'canceled';
  await deliver('subscription.revoked');
  expect(plan).toEqual({ state: 'canceled', subscriptionId: 'sub_1' });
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
  const { nextPlan } = await import('../src/server/plan');
  held = [];
  hold('sub_old', 'active', '2026-11-01T00:00:00Z');
  hold('sub_new', 'active', '2026-12-01T00:00:00Z');
  // A reads while both are live, then waits to commit.
  const a = (await billing.parseWebhook(delivery(subscription('subscription.active', undefined, 'sub_new'))))!;
  // Polar revokes the new one; B reads and commits first.
  held[1].status = 'canceled';
  const b = (await billing.parseWebhook(delivery(subscription('subscription.revoked', undefined, 'sub_new'))))!;
  // Polar revokes the old one; C reads.
  held[0].status = 'canceled';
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
