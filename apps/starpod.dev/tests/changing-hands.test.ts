// A show passes between two owners while they pay, pause and cancel, and
// Polar's events come late, twice or out of order. together.test.ts runs
// everything else a show goes through, with one owner.
import { resolve } from 'node:path';

import { errors } from '@polar-sh/sdk/2026-10';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';

import { hue, type Show } from '../src/server/model';
import { canGoLive } from '../src/server/plan';
import { fc, TIMEOUT } from './properties';
import { dice, Lost, MINUTE, sdk, planStateOf, simulatedPolar, type PolarEvent, type Weather } from './simulated';

vi.mock('@polar-sh/sdk/2026-10', async (original) => ({
  ...(await original<typeof import('@polar-sh/sdk/2026-10')>()),
  createPolar: () => sdk.polar
}));

type Owner = 'u1' | 'u2';
type Status = 'active' | 'past_due' | 'paused' | 'canceled';
type Change = { do: 'hand over' } | { do: 'change'; which: number; to: Status };
type Step = Change | { do: 'pay'; formerOwner: boolean } | { do: 'send again'; which: number } | { do: 'deliver'; which: number; meanwhile?: Change };

let store: typeof import('../src/server/db/store');
let billing: typeof import('../src/server/billing');
let platform: typeof import('../src/server/platform').platform;

beforeAll(async () => {
  for (const key of ['VERCEL_TOKEN', 'POLAR_ACCESS_TOKEN', 'RESEND_API_KEY', 'BLOB_READ_WRITE_TOKEN']) delete process.env[key];
  process.env.TURSO_DATABASE_URL = ':memory:';
  const { db } = await import('../src/server/db');
  await (await import('drizzle-orm/libsql/migrator')).migrate(db, { migrationsFolder: resolve('drizzle') });
  const { user } = await import('../src/server/db/schema');
  await db.insert(user).values([
    { id: 'u1', name: 'Ada', email: 'ada@example.com' },
    { id: 'u2', name: 'Grace', email: 'grace@example.com' }
  ]);
  store = await import('../src/server/db/store');
  billing = await import('../src/server/billing');
  ({ platform } = await import('../src/server/platform'));
});
beforeEach(() => void vi.useFakeTimers({ now: Date.parse('2026-12-22T12:00:00.000Z'), toFake: ['Date'] }));
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const which = fc.nat({ max: 5 });
const change: fc.Arbitrary<Change> = fc.oneof(
  fc.record({ do: fc.constant('hand over' as const) }),
  fc.record({ do: fc.constant('change' as const), which, to: fc.constantFrom<Status>('active', 'past_due', 'paused', 'canceled') })
);
const step: fc.Arbitrary<Step> = fc.oneof(
  change,
  fc.record({ do: fc.constant('pay' as const), formerOwner: fc.boolean() }),
  fc.record({ do: fc.constant('send again' as const), which }),
  fc.record({ do: fc.constant('deliver' as const), which, meanwhile: fc.option(change, { nil: undefined }) })
);

/** Failures after which Polar sends the event again. */
const triedAgain = (error: unknown) =>
  error instanceof Lost || error instanceof errors.ResourceNotFound || /not revoking|behind its events/.test(String(error));

let shows = 0;
const newShow = async () => {
  const id = `hands-${(shows += 1)}`;
  const show: Show = {
    id, ownerId: 'u1', slug: id,
    feed: { url: 'https://example.com/feed.xml', title: 'Fixture', description: '', people: [], fingerprint: 'g:1' },
    draft: { blurb: 'b', description: 'd', people: [], sponsors: [], platforms: {}, rssFeed: 'https://example.com/feed.xml', theme: { accent: hue(292), mode: 'system' }, analytics: true },
    published: null, publication: null, projectId: null, claimToken: null, plan: { state: 'trial' }
  };
  await store.saveShow(show);
  return id;
};

test('whoever holds the show has at most one subscription, which is its plan, and nobody else pays for it', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  await fc.assert(
    fc.property(fc.array(step, { maxLength: 20 }), fc.nat(), fc.constantFrom<Weather>('rough', 'calm'), async (steps, seed, during) => {
      const id = await newShow();
      let weather = during;
      const pass = (ms: number) => void vi.setSystemTime(Date.now() + ms);
      const buyer: { showId: string; ownerId: string } = { showId: id, ownerId: 'u1' };
      const polar = simulatedPolar({ dice: dice(seed), weather: () => weather, pass }, buyer);
      for (const name of ['readSubscriptions', 'revokeSubscription'] as const) {
        vi.spyOn(platform.billing, name).mockImplementation(polar.billing[name] as never);
      }
      const holder = async () => (await store.getShow(id))!.ownerId as Owner;
      const other = (owner: Owner): Owner => (owner === 'u1' ? 'u2' : 'u1');
      const held = new Set<Owner>(['u1']);
      const boughtBy = new Map<string, Owner>();
      const onTheirWay: PolarEvent[] = [];
      const accepted: PolarEvent[] = [];

      const make = async (to: Change) => {
        pass(MINUTE);
        if (to.do === 'change') {
          const left = polar.notEnded();
          const event = left.length > 0 && polar.change(left[to.which % left.length].id, to.to);
          if (event) onTheirWay.push(event);
          return;
        }
        // Lands only while the show is on trial, as the claim link's page has it.
        const next = other(await holder());
        const token = `tok-${id}-${Date.now()}`;
        await store.setClaimToken(id, other(next), token);
        await store.takeLock('domain', id, token);
        if (await store.claimShow(token, next, token)) held.add(next);
        await store.releaseLock('domain', id, token);
      };
      const deliver = async (event: PolarEvent, meanwhile?: Change) => {
        try {
          const read = await polar.billing.parseWebhook(polar.request(event));
          if (meanwhile) await make(meanwhile);
          await billing.handleBillingEvent(read!);
          onTheirWay.splice(onTheirWay.indexOf(event), 1);
          accepted.push(event);
        } catch (error) {
          if (!triedAgain(error)) throw error;
        }
        onTheirWay.push(...polar.ownEvents());
      };

      for (const next of steps) {
        pass(MINUTE);
        if (next.do === 'pay') {
          // A former owner may still have the checkout they opened.
          const now = await holder();
          const owner = next.formerOwner && held.has(other(now)) ? other(now) : now;
          buyer.ownerId = owner;
          const event = polar.sellAnother();
          boughtBy.set(event.data.id, owner);
          onTheirWay.push(event);
        } else if (next.do === 'send again') {
          if (accepted.length > 0) onTheirWay.push(accepted[next.which % accepted.length]);
        } else if (next.do === 'deliver') {
          if (onTheirWay.length > 0) await deliver(onTheirWay[next.which % onTheirWay.length], next.meanwhile);
        } else {
          await make(next);
        }
      }

      weather = 'calm';
      for (let tries = 0; onTheirWay.length > 0; tries++) {
        expect(tries, 'every event is saved in the end').toBeLessThan(200);
        pass(MINUTE);
        await deliver(onTheirWay[tries % onTheirWay.length]);
      }

      const { plan, ownerId } = (await store.getShow(id))!;
      const left = polar.notEnded();
      expect(left.filter((s) => boughtBy.get(s.id) !== ownerId), 'nobody else pays for the show').toEqual([]);
      expect(left.length, 'its owner pays once').toBeLessThan(2);
      expect(canGoLive(plan), 'it is live only while paid for').toBe(left.some((s) => s.status !== 'paused'));
      if (left.length > 0) expect(plan).toMatchObject({ subscriptionId: left[0].id, state: planStateOf(left[0].status) });
    })
  );
}, TIMEOUT);
