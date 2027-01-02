// A show never keeps two paid subscriptions: Publish opens one checkout, and
// a second payment that still gets through is canceled. Runs the routes on
// the real Polar adapter, with a Polar of its own behind the SDK.
import { resolve } from 'node:path';

import { errors } from '@polar-sh/sdk/2026-10';
import type { APIContext } from 'astro';
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

import { hue, type Show } from '../src/server/model';
import { delivery, secret } from './polar-webhook';

type Metadata = Record<string, string>;
type Subscription = {
  id: string;
  status: string;
  started_at: string;
  created_at: string;
  modified_at: string | null;
  cancel_at_period_end: boolean;
  checkout_id: string;
  metadata: Metadata;
};
type Checkout = { id: string; url: string; status: string; expires_at: string; subscription_id: null; metadata: Metadata };

const T = (minute: number) => new Date(Date.parse('2026-12-28T12:00:00Z') + minute * 60_000).toISOString();
const hoisted = vi.hoisted(() => ({ polar: undefined as unknown }));

/** Polar, with one minute between things that happen. Lookups answer as of `replica`, where it is set. */
const polar = {
  minute: 0,
  subs: [] as Subscription[],
  opened: [] as Checkout[],
  replica: undefined as undefined | { subs: Subscription[]; opened: Checkout[] },
  revoked: [] as string[],
  onRevoke: undefined as undefined | (() => void),
  answers: () => polar.replica ?? polar,
  lag: () => void (polar.replica = structuredClone({ subs: polar.subs, opened: polar.opened })),
  tick: () => T((polar.minute += 1)),
  checkouts: {
    create: async ({ metadata }: { metadata: Metadata }) => {
      const id = `cs_${polar.opened.length + 1}`;
      const checkout = { id, url: `https://polar.example/${id}`, status: 'open', expires_at: new Date(Date.now() + 86_400_000).toISOString(), subscription_id: null, metadata };
      polar.opened.push(checkout);
      return { ...checkout };
    },
    update: async (id: string, change: object) => {
      const found = polar.opened.find((c) => c.id === id)!;
      if (found.status !== 'open') throw new Error('The checkout is not open');
      return { ...Object.assign(found, change) };
    },
    get: async (id: string) => {
      const found = polar.answers().opened.find((c) => c.id === id);
      if (!found) throw new errors.ResourceNotFound(404, { error: 'ResourceNotFound', detail: id });
      return { ...found };
    }
  },
  subscriptions: {
    get: async (id: string) => {
      const found = polar.answers().subs.find((s) => s.id === id);
      if (!found) throw new errors.ResourceNotFound(404, { error: 'ResourceNotFound', detail: id });
      return { ...found };
    },
    list: async ({ metadata, status }: { metadata: { showId: string }; status?: string[] }) => ({
      items: polar.answers().subs.filter((s) => s.metadata.showId === metadata.showId && (status?.includes(s.status) ?? true)).map((s) => ({ ...s }))
    }),
    revoke: async (id: string) => {
      polar.onRevoke?.();
      const sub = polar.subs.find((s) => s.id === id)!;
      if (sub.status === 'canceled') throw new Error('AlreadyCanceledSubscription');
      Object.assign(sub, { status: 'canceled', modified_at: polar.tick() });
      polar.revoked.push(id);
    }
  },
  /** A subscription is sold, and its event is what this answers. */
  sell(id: string, metadata: Metadata, checkout_id = `cs_for_${id}`) {
    const at = polar.tick();
    polar.subs.push({ id, status: 'active', started_at: at, created_at: at, modified_at: null, cancel_at_period_end: false, checkout_id, metadata });
    return polar.event('active', id);
  },
  pay(checkoutId: string) {
    const checkout = polar.opened.find((c) => c.id === checkoutId)!;
    const id = checkoutId.replace('cs_', 'sub_');
    checkout.status = 'succeeded';
    return polar.sell(id, checkout.metadata, checkoutId);
  },
  change(id: string, type: string, change: Partial<Subscription>) {
    Object.assign(polar.subs.find((s) => s.id === id)!, change, { modified_at: polar.tick() });
    return polar.event(type, id);
  },
  event: (type: string, id: string) => ({ type: `subscription.${type}`, data: { ...polar.subs.find((s) => s.id === id)! } }),
  paid: (showId: string) => polar.subs.filter((s) => s.metadata.showId === showId && s.status !== 'canceled').map((s) => s.id)
};
hoisted.polar = polar;

vi.mock('@polar-sh/sdk/2026-10', async (original) => {
  const sdk = await original<typeof import('@polar-sh/sdk/2026-10')>();
  return { ...sdk, createPolar: () => hoisted.polar };
});

let store: typeof import('../src/server/db/store');
let publish: typeof import('../src/pages/api/shows/[id]/publish').POST;
let webhook: typeof import('../src/pages/api/billing/webhook').POST;

beforeAll(async () => {
  for (const key of ['VERCEL_TOKEN', 'RESEND_API_KEY', 'BLOB_READ_WRITE_TOKEN']) delete process.env[key];
  Object.assign(process.env, { POLAR_ACCESS_TOKEN: 'unused', POLAR_WEBHOOK_SECRET: secret, TURSO_DATABASE_URL: ':memory:' });
  const { db } = await import('../src/server/db');
  await (await import('drizzle-orm/libsql/migrator')).migrate(db, { migrationsFolder: resolve('drizzle') });
  const { user } = await import('../src/server/db/schema');
  await db.insert(user).values([
    { id: 'u1', name: 'Ada', email: 'ada@example.com' },
    { id: 'u2', name: 'Grace', email: 'grace@example.com' }
  ]);
  store = await import('../src/server/db/store');
  publish = (await import('../src/pages/api/shows/[id]/publish')).POST;
  webhook = (await import('../src/pages/api/billing/webhook')).POST;
});

let id = '';
let shows = 0;
beforeEach(async () => {
  Object.assign(polar, { minute: 0, subs: [], opened: [], replica: undefined, revoked: [], onRevoke: undefined });
  id = `one-${(shows += 1)}`;
  const show: Show = {
    id, ownerId: 'u1', slug: id,
    feed: { url: 'https://example.com/feed.xml', title: 'Fixture', description: '', people: [], fingerprint: 'g:1' },
    draft: { blurb: 'b', description: 'd', people: [], sponsors: [], platforms: {}, rssFeed: 'https://example.com/feed.xml', theme: { accent: hue(292), mode: 'system' }, analytics: true },
    published: null, publication: null, projectId: null, claimToken: null, plan: { state: 'trial' }
  };
  await store.saveShow(show);
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const press = async (as = 'u1') => {
  const request = new Request(`https://starpod.dev/api/shows/${id}/publish`, { method: 'POST', body: '{}' });
  const locals = { signedIn: { user: { id: as, email: `${as}@example.com` } } };
  const response = await publish({ params: { id }, request, locals, url: new URL(request.url) } as unknown as APIContext);
  return { status: response.status, ...((await response.json()) as { checkout?: string; error?: string }) };
};
const deliver = async (event: { type: string; data: object }) => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  return (await webhook({ request: delivery(event) } as unknown as APIContext)).status;
};
const plan = async () => (await store.getShow(id))!.plan;

const handOver = async (from: string, to: string) => {
  const token = `tok-${id}-${to}`;
  await store.setClaimToken(id, from, token);
  await store.takeLock('domain', id, 'claiming');
  expect(await store.claimShow(token, to, 'claiming')).toBeDefined();
  await store.releaseLock('domain', id, 'claiming');
};
const hoursLater = (hours: number) => vi.useFakeTimers({ now: Date.now() + hours * 3_600_000, toFake: ['Date'] });
/** The settings page, which waits for the plan to start, then publishes. */
const waiting = () => `https://starpod.dev/app/${id}?subscribed=1`;
const checkoutId = (url?: string) => url!.split('/').pop()!;
const u1 = () => ({ showId: id, ownerId: 'u1' });
const checkoutMetadata = async () => (await press(), polar.opened.at(-1)!.metadata);

test('pressing Publish twice and paying each time leaves one paid subscription', async () => {
  const checkouts = [await press(), await press()].map(({ checkout }) => checkoutId(checkout));
  const events = [...new Set(checkouts)].map((checkout) => polar.pay(checkout));
  for (const event of events) expect(await deliver(event)).toBe(204);
  expect(polar.paid(id)).toHaveLength(1);
});

describe('one checkout', () => {
  test('Publish pressed again, or twice at once, leads to the same checkout', async () => {
    const [a, b] = await Promise.all([press(), press()]);
    expect(a.checkout).toBe(b.checkout);
    expect((await press()).checkout).toBe(a.checkout);
  });

  test('one whose payment is under way is the one Publish leads to', async () => {
    const { checkout } = await press();
    polar.opened[0].status = 'confirmed';
    expect((await press()).checkout).toBe(checkout);
  });

  test('one opened with a trial its owner no longer gets is changed, unless it is being paid', async () => {
    const show = (await store.getShow(id))!;
    await store.saveShow({ ...show, id: `${id}-had`, slug: `${id}-had`, plan: { state: 'canceled', subscriptionId: `sub_${id}_had` } });
    const { checkout } = await press();
    await store.changePlan(id, (plan) => ({ ...plan, checkout: { ...plan.checkout!, freeDays: 14 } }));

    polar.opened[0].status = 'confirmed';
    expect((await press()).checkout).toBe(checkout);
    expect((await plan()).checkout).toMatchObject({ freeDays: 14 });
    expect(polar.opened[0]).not.toHaveProperty('allow_trial');

    polar.opened[0].status = 'open';
    expect((await press()).checkout).toBe(checkout);
    expect(polar.opened).toEqual([expect.objectContaining({ allow_trial: false, trial_interval: null })]);
    expect((await plan()).checkout!.freeDays).toBeUndefined();

    const { platform } = await import('../src/server/platform');
    expect(await platform.billing.setFreeDays((await plan()).checkout!, 14)).toBe(true);
    expect(polar.opened[0]).toMatchObject({ allow_trial: true, trial_interval: 'day', trial_interval_count: 14 });
  });

  test('one that Polar’s lookup hasn’t heard of yet is still the one', async () => {
    polar.lag();
    const { checkout } = await press();
    expect((await press()).checkout).toBe(checkout);
    expect(polar.opened).toHaveLength(1);
  });

  test('once paid, Publish waits for the event instead of selling again, while the lookup lacks the subscription', async () => {
    polar.pay(checkoutId((await press()).checkout));
    polar.replica = { subs: [], opened: polar.opened };
    expect((await press()).checkout).toBe(waiting());
    expect(await plan()).toMatchObject({ state: 'trial' });
    expect(polar.opened).toHaveLength(1);
  });

  test('once paid, Publish starts the plan though the event never comes', async () => {
    const event = polar.pay(checkoutId((await press()).checkout));
    expect((await press()).checkout).toBe(waiting());
    expect(await plan()).toMatchObject({ state: 'active', subscriptionId: 'sub_1' });
    expect(await deliver(event)).toBe(204);
    expect(await plan()).toMatchObject({ state: 'active', subscriptionId: 'sub_1' });
    expect(polar.opened).toHaveLength(1);
  });

  test('once paid and paused, Publish says the plan changed though no event came', async () => {
    polar.pay(checkoutId((await press()).checkout));
    polar.change('sub_1', 'paused', { status: 'paused' });
    expect(await press()).toMatchObject({ status: 409 });
    expect(await plan()).toMatchObject({ state: 'paused', subscriptionId: 'sub_1' });
  });

  test('one that Publish read is still canceled once an earlier one’s event comes', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const first = polar.sell('sub_0', await checkoutMetadata());
    polar.pay('cs_1');
    expect((await press()).checkout).toBe(waiting());
    expect(await deliver(first)).toBe(204);
    expect(polar.revoked).toEqual(['sub_1']);
    expect(await plan()).toMatchObject({ state: 'active', subscriptionId: 'sub_0' });
  });

  test.each(['expired', 'failed'])('one that has %s makes way for a new one', async (status) => {
    await press();
    polar.opened[0].status = status;
    expect((await press()).checkout).toBe('https://polar.example/cs_2');
  });

  test('one being paid as its time runs out is waited for, and makes way an hour later', async () => {
    await press();
    polar.opened[0].status = 'confirmed';
    hoursLater(24.5);
    expect((await press()).checkout).toBe(waiting());
    hoursLater(1);
    expect((await press()).checkout).toBe('https://polar.example/cs_2');
  });

  test.each([0, 24.5])('opens none while Polar can’t say how the saved one stands, %s hours on', async (hours) => {
    await press();
    hoursLater(hours);
    vi.spyOn(polar.checkouts, 'get').mockRejectedValue(new Error('Polar is down'));
    await expect(press()).rejects.toThrow('Polar is down');
    expect(polar.opened).toHaveLength(1);
  });

  test('opens none for an hour after its time if Polar’s lookup lacks it', async () => {
    await press();
    polar.replica = { subs: [], opened: [] };
    hoursLater(24.5);
    expect((await press()).checkout).toBe(waiting());
    expect(polar.opened).toHaveLength(1);
    hoursLater(1);
    expect((await press()).checkout).toBe('https://polar.example/cs_2');
  });

  test.each([
    ['starts the plan it paid for', 'active', () => waiting()],
    ['makes way once its subscription has ended', 'canceled', () => 'https://polar.example/cs_2']
  ])('one that Polar’s lookup lacks just after its time %s', async (_, status, leadsTo) => {
    polar.pay(checkoutId((await press()).checkout));
    polar.change('sub_1', status, { status });
    polar.replica = { subs: polar.subs, opened: [] };
    hoursLater(24.5);
    expect((await press()).checkout).toBe(leadsTo());
    expect(await plan()).toMatchObject({ state: status });
  });

  describe('long over, while Polar can’t say how it stands', () => {
    const longOver = async () => {
      await press();
      hoursLater(25);
      vi.spyOn(polar.checkouts, 'get').mockRejectedValue(new Error('Polar is down'));
    };

    test('makes way for a new one', async () => {
      await longOver();
      expect((await press()).checkout).toBe('https://polar.example/cs_2');
    });

    test('is still the one if it sold a subscription', async () => {
      await longOver();
      polar.pay('cs_1');
      expect((await press()).checkout).toBe(waiting());
      expect(await plan()).toMatchObject({ state: 'active', subscriptionId: 'sub_1' });
      expect(polar.opened).toHaveLength(1);
    });

    test('opens none if the subscriptions can’t be read either', async () => {
      await longOver();
      vi.spyOn(polar.subscriptions, 'list').mockRejectedValue(new Error('Polar is down'));
      await expect(press()).rejects.toThrow('Polar is down');
      expect(polar.opened).toHaveLength(1);
    });
  });

  test('isn’t handed to a new owner', async () => {
    const theirs = await press();
    await handOver('u1', 'u2');
    const mine = await press('u2');
    expect(mine.checkout).not.toBe(theirs.checkout);
    expect(polar.opened[1].metadata.ownerId).toBe('u2');
    expect((await press('u2')).checkout).toBe(mine.checkout);
  });

  test('isn’t given out if the plan starts while it is being opened', async () => {
    const { create } = polar.checkouts;
    vi.spyOn(polar.checkouts, 'create').mockImplementationOnce(async (input) => {
      await deliver(polar.sell('sub_9', u1()));
      return create(input);
    });
    expect(await press()).toMatchObject({ status: 409 });
  });
});

describe('an owner whose subscription has ended can subscribe again', () => {
  const buysAgain = async () => {
    const again = checkoutId((await press()).checkout);
    expect(again).toBe('cs_2');
    expect(checkoutId((await press()).checkout)).toBe(again);
    expect(await deliver(polar.pay(again))).toBe(204);
    expect(await plan()).toMatchObject({ state: 'active', subscriptionId: 'sub_2' });
  };
  const end = () => polar.change('sub_1', 'revoked', { status: 'canceled' });

  test.each([0, 90 * 24])('%s hours later', async (hours) => {
    await deliver(polar.pay(checkoutId((await press()).checkout)));
    await deliver(end());
    expect(await plan()).toMatchObject({ state: 'canceled' });
    hoursLater(hours);
    await buysAgain();
    expect(polar.revoked).toEqual([]);
  });

  test('though the lookup still has it', async () => {
    await deliver(polar.pay(checkoutId((await press()).checkout)));
    polar.lag();
    await deliver(end());
    expect((await press()).checkout).toBe('https://polar.example/cs_2');
    polar.replica = undefined;
    await buysAgain();
  });

  test('though none of its events ever came', async () => {
    polar.pay(checkoutId((await press()).checkout));
    end();
    await buysAgain();
  });

  test('after Studio canceled it as a second, and the first then ended', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const metadata = await checkoutMetadata();
    await deliver(polar.sell('sub_0', metadata));
    await deliver(polar.pay('cs_1'));
    expect(polar.revoked).toEqual(['sub_1']);
    await deliver(polar.change('sub_0', 'revoked', { status: 'canceled' }));
    await buysAgain();
  });

  test('after paying for a show that was handed over, and getting it back', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await press();
    await handOver('u1', 'u2');
    await deliver(polar.pay('cs_1'));
    expect(polar.revoked).toEqual(['sub_1']);
    await deliver(polar.event('revoked', 'sub_1'));
    await handOver('u2', 'u1');
    await buysAgain();
  });
});

describe('a second payment that still gets through', () => {
  /** sub_1 and then sub_2, bought by the same owner; their events are not delivered yet. */
  const twoSold = async () => {
    const metadata = await checkoutMetadata();
    return [polar.sell('sub_1', metadata), polar.sell('sub_2', metadata)];
  };
  const kept = async () => {
    expect(polar.revoked).toEqual(['sub_2']);
    expect(await plan()).toMatchObject({ state: 'active', subscriptionId: 'sub_1' });
  };

  test.each([
    ['in order', [0, 1]],
    ['the second first', [1, 0]],
    ['each again and again', [1, 1, 0, 1, 0, 0, 1]]
  ])('is canceled, and the first kept: %s', async (_, order) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const events = await twoSold();
    for (const i of order) expect(await deliver(events[i])).toBe(204);
    await kept();
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/revoking sub_2.*already has sub_1.*[Rr]efund/));
    await deliver(polar.event('revoked', 'sub_2'));
    await kept();
  });

  test('is canceled once when every delivery comes at once', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const [a, b] = await twoSold();
    const pending = [a, b, b, a, b];
    while (pending.length > 0) {
      const statuses = await Promise.all(pending.map(deliver));
      pending.splice(0, Infinity, ...pending.filter((_, i) => statuses[i] !== 204));
    }
    await kept();
  });

  test('is canceled though each delivery’s list lacks the other subscription', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const events = await twoSold();
    vi.spyOn(polar.subscriptions, 'list').mockResolvedValue({ items: [] });
    for (const event of events) await deliver(event);
    await kept();
  });

  test('is canceled beside a first one saved before plans kept times', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const metadata = await checkoutMetadata();
    polar.sell('sub_1', { showId: id });
    await store.changePlan(id, () => ({ state: 'active', subscriptionId: 'sub_1' }));
    await deliver(polar.sell('sub_2', metadata));
    await kept();
  });

  test('leaves one of three', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const events = await twoSold();
    const third = polar.sell('sub_3', polar.opened[0].metadata);
    for (const event of [third, events[1], events[0]]) await deliver(event);
    expect(polar.paid(id)).toEqual(['sub_1']);
    expect(await plan()).toMatchObject({ state: 'active', subscriptionId: 'sub_1' });
  });

  test.each([
    ['paused', { status: 'paused' }, 'paused'],
    ['past_due', { status: 'past_due' }, 'past_due']
  ])('is canceled though the first is %s', async (type, change, state) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const metadata = await checkoutMetadata();
    await deliver(polar.sell('sub_1', metadata));
    await deliver(polar.change('sub_1', type, change));
    expect(await deliver(polar.sell('sub_2', metadata))).toBe(204);
    expect(polar.revoked).toEqual(['sub_2']);
    expect(await plan()).toMatchObject({ state, subscriptionId: 'sub_1' });
  });

  test('stays when the first is set to end with its period, and is the plan once it has', async () => {
    const metadata = await checkoutMetadata();
    await deliver(polar.sell('sub_1', metadata));
    polar.change('sub_1', 'canceled', { cancel_at_period_end: true });
    await deliver(polar.sell('sub_2', metadata));
    await deliver(polar.change('sub_1', 'revoked', { status: 'canceled' }));
    expect(polar.revoked).toEqual([]);
    expect(await plan()).toMatchObject({ state: 'active', subscriptionId: 'sub_2' });
  });

  test('stays when the first has ended, though the lookup still has it', async () => {
    const metadata = await checkoutMetadata();
    await deliver(polar.sell('sub_1', metadata));
    polar.lag();
    await deliver(polar.change('sub_1', 'revoked', { status: 'canceled' }));
    const second = polar.sell('sub_2', metadata);
    polar.replica!.subs.push({ ...second.data });
    expect(await deliver(second)).toBe(204);
    expect(polar.revoked).toEqual([]);
    expect(await plan()).toMatchObject({ state: 'active', subscriptionId: 'sub_2' });
  });

  test('stays when the first ends while the delivery waits for the lock', async () => {
    const metadata = await checkoutMetadata();
    await deliver(polar.sell('sub_1', metadata));
    const second = polar.sell('sub_2', metadata);
    await store.takeLock('domain', id, 'someone');
    const delivered = deliver(second);
    await vi.waitFor(async () => expect(await plan()).toMatchObject({ subscriptionId: 'sub_2' }));
    polar.change('sub_1', 'revoked', { status: 'canceled' });
    await store.releaseLock('domain', id, 'someone');
    expect(await delivered).toBe(204);
    expect(polar.revoked).toEqual([]);
  });

  test('waits for Polar’s next try while the show’s lock is held, a lookup is behind, or Polar fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const metadata = await checkoutMetadata();
    await deliver(polar.sell('sub_1', metadata));
    const second = polar.sell('sub_2', metadata);
    await store.takeLock('domain', id, 'someone');
    expect(await deliver(second)).toBe(503);
    await store.releaseLock('domain', id, 'someone');

    polar.lag();
    await deliver(polar.change('sub_1', 'paused', { status: 'paused' }));
    expect(await deliver(second)).toBe(503);
    expect(polar.revoked).toEqual([]);
    polar.replica = undefined;

    polar.onRevoke = () => {
      throw new Error('Polar is down');
    };
    expect(await deliver(second)).toBe(503);
    polar.onRevoke = undefined;
    expect(await deliver(second)).toBe(204);
    expect(polar.revoked).toEqual(['sub_2']);
    expect(await plan()).toMatchObject({ state: 'paused', subscriptionId: 'sub_1' });
  });

  describe.each([
    ['Polar’s answer to that is lost', async () => {
      throw new Error('The answer was lost');
    }],
    ['saving that fails', async () => {
      const { db } = await import('../src/server/db');
      vi.spyOn(db, 'update').mockImplementationOnce(() => {
        throw new Error('The database is down');
      });
    }]
  ])('is canceled, but %s, and its own event never comes', (_, fails) => {
    const failsOnce = async (type: string, status: string) => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      const metadata = await checkoutMetadata();
      await deliver(polar.sell('sub_1', metadata));
      const event = polar.change('sub_1', type, { status });
      polar.sell('sub_2', metadata);
      const { revoke } = polar.subscriptions;
      vi.spyOn(polar.subscriptions, 'revoke').mockImplementationOnce(async (sub) => {
        await revoke(sub);
        await fails();
      });
      expect(await deliver(event)).toBe(503);
      expect(polar.revoked).toEqual(['sub_2']);
      return event;
    };

    test('a paused first is the plan again at the next try', async () => {
      expect(await deliver(await failsOnce('paused', 'paused'))).toBe(204);
      expect(polar.revoked).toEqual(['sub_2']);
      expect(await plan()).toMatchObject({ state: 'paused', subscriptionId: 'sub_1' });
    });

    test('the plan has ended once the first ends before the next try', async () => {
      const event = await failsOnce('past_due', 'past_due');
      for (const next of [polar.change('sub_1', 'revoked', { status: 'canceled' }), event]) {
        expect(await deliver(next)).toBe(204);
        expect(await plan()).toMatchObject({ state: 'canceled' });
      }
    });
  });

  test('is canceled beside a paused first, and one still paid for until its period ends is the plan', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const metadata = await checkoutMetadata();
    await deliver(polar.sell('sub_1', metadata));
    polar.change('sub_1', 'canceled', { cancel_at_period_end: true });
    await deliver(polar.sell('sub_2', metadata));
    await deliver(polar.change('sub_2', 'paused', { status: 'paused' }));
    expect(await deliver(polar.sell('sub_3', metadata))).toBe(204);
    expect(polar.revoked).toEqual(['sub_3']);
    expect(await plan()).toMatchObject({ state: 'active', subscriptionId: 'sub_1' });
  });

  test('stays when it was sold before a show had one checkout, as does the first', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const metadata = await checkoutMetadata();
    const old = [polar.sell('sub_1', u1()), polar.sell('sub_2', u1())];
    for (const event of [...old, ...old]) expect(await deliver(event)).toBe(204);
    await deliver(polar.change('sub_1', 'past_due', { status: 'past_due' }));
    await deliver(polar.change('sub_1', 'active', { status: 'active' }));
    expect(polar.revoked).toEqual([]);
    await deliver(polar.sell('sub_3', metadata));
    expect(polar.revoked).toEqual(['sub_3']);
  });
});

describe('a plan that ends while a paused subscription is left', () => {
  /** Two that a show had before, both kept, the newer one its plan. */
  const before = async () => {
    for (const sub of ['sub_1', 'sub_2']) await deliver(polar.sell(sub, u1()));
    expect(await plan()).toMatchObject({ state: 'active', subscriptionId: 'sub_2' });
  };
  const paused = async () => {
    expect(await plan()).toMatchObject({ state: 'paused', subscriptionId: 'sub_1' });
    expect(await press()).toMatchObject({ status: 409, error: expect.stringContaining('paused') });
    expect(polar.opened).toHaveLength(0);
  };

  test('takes the paused one, though the end was read before the pause and saved after', async () => {
    await before();
    const ended = polar.change('sub_2', 'revoked', { status: 'canceled' });
    const { list } = polar.subscriptions;
    vi.spyOn(polar.subscriptions, 'list').mockImplementationOnce(async (query) => {
      const read = await list(query);
      await deliver(polar.change('sub_1', 'paused', { status: 'paused' }));
      return read;
    });
    expect(await deliver(ended)).toBe(204);
    await paused();
  });

  test('waits for Polar’s next try while the lookup hasn’t heard of the pause', async () => {
    await before();
    polar.lag();
    await deliver(polar.change('sub_1', 'paused', { status: 'paused' }));
    const ended = polar.change('sub_2', 'revoked', { status: 'canceled' });
    expect(await deliver(ended)).toBe(503);
    polar.replica = undefined;
    expect(await deliver(ended)).toBe(204);
    await paused();
  });
});
