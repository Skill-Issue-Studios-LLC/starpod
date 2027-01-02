import { describe, expect, test, vi } from 'vitest';

import type { Plan } from '../src/server/model';
import { nextPlan } from '../src/server/plan';
import { polarBilling, type Subscriptions } from '../src/server/platform/polar-billing';
import { BadSignature, type BillingEvent } from '../src/server/platform/types';
import { delivery, secret } from './polar-webhook';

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
const withStatus = (status?: string[]) => held.filter((s) => status?.includes(s.status) ?? true);
const subscriptions: Subscriptions = {
  get: async (id) => held.find((s) => s.id === id)!,
  list: async ({ status }) => ({ items: withStatus(status) }),
  async *iterList({ status }) {
    yield* withStatus(status);
  }
};
const billing = polarBilling({ accessToken: 'unused', webhookSecret: secret, environment: 'sandbox', subscriptions });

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

const at = (time: string) => Date.parse(time);

test('a paid, failed or ended subscription moves that show’s plan', async () => {
  const seen = { subscriptionId: 'sub_1', at: at('2026-12-10T00:00:00Z') };
  held = [];
  hold('sub_1', 'active', '2026-12-01T00:00:00Z');
  expect(await billing.parseWebhook(delivery(subscription('subscription.active')))).toEqual({
    showId: 's1',
    subscriptionId: 'sub_1',
    changes: [{ type: 'subscribed', ...seen }]
  });
  held[0].status = 'past_due';
  expect(await billing.parseWebhook(delivery(subscription('subscription.past_due')))).toEqual({
    showId: 's1',
    subscriptionId: 'sub_1',
    changes: [
      { type: 'subscribed', ...seen },
      { type: 'payment_failed', ...seen }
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
      { type: 'subscribed', subscriptionId: 'sub_new', at: at('2026-12-01T00:00:00Z') }
    ]
  });
  // Both paid for a while: the old one ending leaves the show on the new one.
  held[0].status = 'active';
  expect(await billing.parseWebhook(activated())).toEqual({
    showId: 's1',
    subscriptionId: 'sub_old',
    changes: [
      { type: 'subscribed', subscriptionId: 'sub_old', at: at('2026-11-20T00:00:00Z') },
      { type: 'subscribed', subscriptionId: 'sub_new', at: at('2026-12-01T00:00:00Z') }
    ]
  });
  held[0].status = 'canceled';
  expect(await billing.parseWebhook(delivery(subscription('subscription.revoked', undefined, 'sub_old')))).toEqual({
    showId: 's1',
    subscriptionId: 'sub_old',
    changes: [
      { type: 'ended', subscriptionId: 'sub_old' },
      { type: 'subscribed', subscriptionId: 'sub_new', at: at('2026-12-01T00:00:00Z') }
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

  test('whatever order they are saved in, the plan is as the newest has it', async () => {
    // Each read while Polar's lookup was at its own event, then held up.
    const events: BillingEvent[] = [];
    for (const [i, { type, status, at }] of HISTORY.entries()) {
      held = [];
      hold('sub_1', HISTORY[0].status, HISTORY[0].at);
      if (i > 0) becomes(held[0], status, at);
      events.push((await billing.parseWebhook(delivery(subscription(type, undefined, 'sub_1', at))))!);
    }
    /** Every way to save some of the events, each once. */
    const orders = (left: number[]): number[][] => [[], ...left.flatMap((i) => orders(left.filter((j) => j !== i)).map((rest) => [i, ...rest]))];
    for (const order of orders(HISTORY.map((_, i) => i)).slice(1)) {
      const plan = order.flatMap((i) => events[i].changes).reduce<Plan>(nextPlan, { state: 'trial' });
      expect(plan.state, `saved in the order ${order}`).toBe(HISTORY[Math.max(...order)].plan);
    }
  });
});

test('of two paused subscriptions, a lookup that still has one active doesn’t bring it back', async () => {
  held = [];
  hold('sub_a', 'active', '2026-11-01T00:00:00Z');
  hold('sub_b', 'active', '2026-12-01T00:00:00Z');
  const handle = async (plan: Plan, type: string, id: string, at: string) =>
    (await billing.parseWebhook(delivery(subscription(type, undefined, id, at))))!.changes.reduce(nextPlan, plan);
  let plan = await handle({ state: 'active', subscriptionId: 'sub_b' }, 'subscription.paused', 'sub_b', '2026-12-10T00:00:00Z');
  expect(plan).toMatchObject({ state: 'active', subscriptionId: 'sub_a' });
  plan = await handle(plan, 'subscription.paused', 'sub_a', '2026-12-11T00:00:00Z');
  expect(plan).toMatchObject({ state: 'paused', subscriptionId: 'sub_a' });
  plan = await handle(plan, 'subscription.resumed', 'sub_b', '2026-12-12T00:00:00Z');
  expect(plan).toMatchObject({ state: 'active', subscriptionId: 'sub_b' });
});

test('a show’s open subscriptions are the ones that bill or can resume', async () => {
  held = [];
  for (const status of ['active', 'trialing', 'past_due', 'paused', 'canceled', 'unpaid']) hold(`sub_${status}`, status, '2026-12-01T00:00:00Z');
  expect(await billing.openSubscriptions('s1')).toEqual(['sub_active', 'sub_trialing', 'sub_past_due', 'sub_paused']);
});

test('however many a show has, all of them are found', async () => {
  // The SDK itself, on a stand-in for Polar's API that answers a page at a time.
  const open = Array.from({ length: 101 }, (_, i) => ({ id: `sub_${i}`, status: 'active' }));
  vi.stubGlobal('fetch', async (input: string | URL | Request) => {
    const { searchParams } = new URL(input instanceof Request ? input.url : input);
    const [page, limit] = [Number(searchParams.get('page') ?? 1), Number(searchParams.get('limit'))];
    return Response.json({
      items: open.slice((page - 1) * limit, page * limit),
      pagination: { total_count: open.length, max_page: Math.ceil(open.length / limit) }
    });
  });
  try {
    const real = polarBilling({ accessToken: 'unused', webhookSecret: secret, environment: 'sandbox' });
    expect(await real.openSubscriptions('s1')).toEqual(open.map((s) => s.id));
  } finally {
    vi.unstubAllGlobals();
  }
});

test.each<[string, Plan]>([
  ['paused since', { state: 'paused', subscriptionId: 'sub_b', seen: { sub_b: at('2026-12-10T00:00:00Z') } }],
  ['ended since', { state: 'canceled', subscriptionId: 'sub_b' }]
])('a subscription that resumes counts, though the lookup still has a newer one active that has %s', async (_, plan) => {
  held = [];
  hold('sub_a', 'active', '2026-11-01T00:00:00Z');
  hold('sub_b', 'active', '2026-12-01T00:00:00Z');
  const resumed = subscription('subscription.resumed', undefined, 'sub_a', '2026-12-11T00:00:00Z');
  const event = (await billing.parseWebhook(delivery(resumed)))!;
  expect(event.changes.reduce(nextPlan, plan)).toMatchObject({ state: 'active', subscriptionId: 'sub_a' });
});

test('once the subscription that pays ends, one paused earlier is the plan’s: it can resume, so none is sold', async () => {
  held = [];
  hold('sub_a', 'active', '2026-11-01T00:00:00Z');
  hold('sub_b', 'active', '2026-12-01T00:00:00Z');
  let plan: Plan = { state: 'active', subscriptionId: 'sub_b' };
  const happens = async (type: string, id: string, time: string) => {
    becomes(held.find((s) => s.id === id)!, STATUS[type] ?? 'active', time);
    const event = (await billing.parseWebhook(delivery(subscription(type, undefined, id, time))))!;
    plan = event.changes.reduce(nextPlan, plan);
  };
  await happens('subscription.paused', 'sub_a', '2026-12-10T00:00:00Z');
  expect(plan).toMatchObject({ state: 'active', subscriptionId: 'sub_b' });
  await happens('subscription.revoked', 'sub_b', '2026-12-11T00:00:00Z');
  expect(plan).toMatchObject({ state: 'paused', subscriptionId: 'sub_a' });
  await happens('subscription.resumed', 'sub_a', '2026-12-12T00:00:00Z');
  expect(plan).toMatchObject({ state: 'active', subscriptionId: 'sub_a' });
  await happens('subscription.revoked', 'sub_a', '2026-12-13T00:00:00Z');
  expect(plan).toMatchObject({ state: 'canceled', subscriptionId: 'sub_a' });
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
    changes: [{ type: 'subscribed', subscriptionId: 'sub_mine', at: at('2026-12-10T00:00:00Z') }]
  });
});

describe('a free trial', () => {
  const ends = '2026-12-15T00:00:00Z';
  const created = (status: string) => {
    const event = subscription('subscription.created', undefined, 'sub_1', '2026-12-01T00:00:00Z');
    return delivery({ ...event, data: { ...event.data, status, trial_end: status === 'trialing' ? ends : null } });
  };

  test('starts the plan, with the day it ends', async () => {
    held = [];
    hold('sub_1', 'trialing', '2026-12-01T00:00:00Z');
    Object.assign(held[0], { trial_end: ends });
    const event = (await billing.parseWebhook(created('trialing')))!;
    expect(event.changes.reduce(nextPlan, { state: 'trial' } as Plan)).toMatchObject({
      state: 'active',
      subscriptionId: 'sub_1',
      freeUntil: at(ends)
    });
  });

  // Read as it stands, one that isn't paid yet would be recorded as ended, and never come back.
  test.each(['incomplete', 'active'])('a new subscription that is %s is left to its next event', async (status) => {
    held = [];
    hold('sub_1', status, '2026-12-01T00:00:00Z');
    expect(await billing.parseWebhook(created(status))).toBeNull();
  });

  const onTrial: Plan = { state: 'active', subscriptionId: 'sub_1', freeUntil: at(ends), seen: { sub_1: at('2026-12-01T00:00:00Z') } };
  test.each([
    ['whose first payment fails stays live while Polar tries again', 'subscription.past_due', 'past_due'],
    ['whose payment then goes through is paid for', 'subscription.active', 'active'],
    ['canceled takes the site offline once it ends', 'subscription.revoked', 'canceled']
  ])('one %s', async (_, type, state) => {
    held = [];
    hold('sub_1', state, '2026-12-01T00:00:00Z');
    Object.assign(held[0], { trial_end: ends });
    const event = (await billing.parseWebhook(delivery(subscription(type, undefined, 'sub_1', '2026-12-15T00:01:00Z'))))!;
    const plan = event.changes.reduce(nextPlan, onTrial);
    expect(plan.state).toBe(state);
    expect(plan).not.toHaveProperty('freeUntil', at(ends));
  });
});
