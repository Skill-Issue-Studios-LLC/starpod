// Polar's deliveries, Publish, claims and what customers do at Polar, for one
// show, overlapping in any order (overlap.ts). changing-hands.test.ts has
// longer lives of a show, one delivery at a time.
import { resolve } from 'node:path';

import { errors } from '@polar-sh/sdk/2027-01';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';

import { hue, type Show } from '../src/server/model';
import { canGoLive } from '../src/server/plan';
import { allInTurn, inTurn, Lost as LostHere, OVERLAP_RUNS, together, turns } from './overlap';
import { fc, TIMEOUT } from './properties';
import { dice, Lost, MINUTE, planStateOf, sdk, simulatedPolar, type PolarEvent, type Weather } from './simulated';

vi.mock('@polar-sh/sdk/2027-01', async (original) => ({
  ...(await original<typeof import('@polar-sh/sdk/2027-01')>()),
  createPolar: () => sdk.polar
}));
vi.mock('../src/server/db/store', async (original) => allInTurn(await original<object>(), false));

let store: typeof import('../src/server/db/store');
let billing: typeof import('../src/server/billing');
let checkout: typeof import('../src/server/checkout');
let domains: typeof import('../src/server/domains');
let platform: typeof import('../src/server/platform').platform;

beforeAll(async () => {
  for (const key of ['VERCEL_TOKEN', 'POLAR_ACCESS_TOKEN', 'RESEND_API_KEY', 'BLOB_READ_WRITE_TOKEN']) delete process.env[key];
  process.env.TURSO_DATABASE_URL = ':memory:';
  const { db } = await import('../src/server/db');
  await (await import('drizzle-orm/libsql/migrator')).migrate(db, { migrationsFolder: resolve('drizzle') });
  const { user } = await import('../src/server/db/schema');
  await db.insert(user).values(['u1', 'u2'].map((id) => ({ id, name: id, email: `${id}@example.com` })));
  store = await import('../src/server/db/store');
  billing = await import('../src/server/billing');
  checkout = await import('../src/server/checkout');
  domains = await import('../src/server/domains');
  ({ platform } = await import('../src/server/platform'));
});
beforeEach(() => void vi.useFakeTimers({ now: Date.parse('2026-12-22T12:00:00.000Z'), toFake: ['Date', 'setTimeout', 'clearTimeout'] }));
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const request = fc.oneof(
  { weight: 5, arbitrary: fc.record({ does: fc.constant('deliver' as const), which: fc.nat({ max: 3 }) }) },
  { weight: 3, arbitrary: fc.record({ does: fc.constant('publish' as const), pays: fc.boolean() }) },
  { weight: 1, arbitrary: fc.record({ does: fc.constant('second payment' as const) }) },
  { weight: 1, arbitrary: fc.record({ does: fc.constant('claim' as const) }) },
  { weight: 3, arbitrary: fc.record({ does: fc.constant('change' as const), which: fc.nat({ max: 2 }), to: fc.constantFrom('active' as const, 'past_due' as const, 'paused' as const, 'canceled' as const) }) }
);
const rounds = fc.array(fc.record({ requests: fc.array(request, { minLength: 1, maxLength: 3, size: 'max' }), turns }), { minLength: 1, maxLength: 5, size: 'max' });

/** Failures after which Polar sends the event again, or the owner presses again. */
const triedAgain = (error: unknown) =>
  error instanceof Lost || error instanceof LostHere || error instanceof errors.ResourceNotFound || /not revoking|behind its events/.test(String(error));

type Rounds = typeof rounds extends fc.Arbitrary<infer T> ? T : never;
/** Bad orders found before. */
const examples: [Rounds, number, Weather][] = [
  // A delivery is about to cancel a former owner's subscription, and stalls while the show is handed back to them.
  [
    [
      { requests: [{ does: 'publish', pays: true }, { does: 'claim' }], turns: [] },
      { requests: [{ does: 'deliver', which: 0 }, { does: 'claim' }], turns: [{ after: 1, to: 0, what: 'stall' }] },
      { requests: [{ does: 'deliver', which: 0 }], turns: [] }
    ],
    0,
    'calm'
  ]
];

let shows = 0;
test('an owner is left with one subscription, the show’s plan, whatever overlaps', async () => {
  await fc.assert(
    fc.property(rounds, fc.nat(), fc.constantFrom<Weather>('rough', 'calm'), async (rounds, seed, during) => {
      vi.spyOn(console, 'warn').mockImplementation(() => {});
      vi.spyOn(console, 'error').mockImplementation(() => {});
      const id = `overlap-${(shows += 1)}`;
      await store.saveShow({
        id, ownerId: 'u1', slug: id,
        feed: { url: 'https://example.com/feed.xml', title: 'F', description: '', people: [], fingerprint: 'g:1' },
        draft: { blurb: 'b', description: 'd', people: [], sponsors: [], platforms: {}, rssFeed: 'https://example.com/feed.xml', theme: { accent: hue(292), mode: 'system' }, analytics: true },
        published: null, publication: null, projectId: null, claimToken: null, plan: { state: 'trial' }
      } satisfies Show);
      let weather = during;
      const buyer = { showId: id, ownerId: 'u1' };
      const polar = simulatedPolar({ dice: dice(seed), weather: () => weather, pass: (ms) => void vi.setSystemTime(Date.now() + ms) }, buyer);
      const holder = async () => (await store.getShow(id))!.ownerId;
      const buyerOf = (s: { metadata?: Record<string, unknown> }) => s.metadata?.ownerId;
      const onTheirWay: PolarEvent[] = [];
      const history: string[] = [];
      let wrong = '';
      const revoke = async (subscriptionId: string) => {
        const { ownerId } = (await store.getShow(id))!;
        const mine = () => polar.goingOn().filter((s) => buyerOf(s) === ownerId);
        const before = mine().map((s) => s.id);
        try {
          await polar.billing.revokeSubscription(subscriptionId);
        } finally {
          // Also when Polar canceled it and its answer was lost.
          // Polar's lookup can lag behind a change its customer has just made, and nothing else tells Studio.
          const changedUnheard = onTheirWay.some((e) => e.data.id !== subscriptionId && !['subscription.created', 'subscription.active'].includes(e.type));
          if (before.includes(subscriptionId) && mine().length === 0 && !changedUnheard) wrong ||= `Studio canceled ${subscriptionId}, all that ${ownerId} had`;
        }
      };
      for (const name of ['readSubscriptions', 'checkoutSubscription', 'setFreeDays', 'checkoutState', 'boughtWith'] as const) {
        vi.spyOn(platform.billing, name).mockImplementation(inTurn(name, true, polar.billing[name] as never) as never);
      }
      vi.spyOn(platform.billing, 'revokeSubscription').mockImplementation(inTurn('revokeSubscription', true, revoke));
      const read = inTurn('parseWebhook', true, (event: PolarEvent) => polar.billing.parseWebhook(polar.request(event)));
      const atPolar = inTurn('(at Polar)', false, async (change: () => PolarEvent | undefined) => {
        const event = change();
        if (event) onTheirWay.push(event);
        return event && `${event.data.id} ${(event.data as { status?: string }).status}`;
      });
      const deliver = async (event: PolarEvent) => {
        try {
          await billing.handleBillingEvent((await read(event))!);
          // Another delivery of the same event may have been saved first.
          if (onTheirWay.includes(event)) onTheirWay.splice(onTheirWay.indexOf(event), 1);
          return `${event.type} of ${event.data.id} saved`;
        } catch (error) {
          if (!triedAgain(error)) throw error;
          return `to be sent again: ${error}`;
        } finally {
          onTheirWay.push(...polar.ownEvents());
        }
      };
      for (const [n, round] of rounds.entries()) {
        const planned: Record<string, () => Promise<unknown>> = {};
        const show = (await store.getShow(id))!;
        for (const [i, r] of round.requests.entries()) {
          planned[`${n}.${i} ${r.does}`] = async () => {
            switch (r.does) {
              case 'deliver':
                return onTheirWay.length > 0 ? deliver(onTheirWay[r.which % onTheirWay.length]) : 'nothing';
              case 'publish': {
                if (canGoLive(show.plan) || show.plan.state === 'paused') return 'no checkout';
                const url = await checkout.checkoutUrl(show, 'a@example.com', 'https://starpod.dev/app/x').catch((error: unknown) => {
                  if (!triedAgain(error)) throw error;
                });
                if (!url || !r.pays || url.endsWith('?subscribed=1')) return url ?? 'none';
                return atPolar(() => polar.buy(url));
              }
              case 'second payment':
                buyer.ownerId = show.ownerId;
                return atPolar(() => polar.sellAnother());
              case 'change':
                return atPolar(() => {
                  const left = polar.notEnded();
                  return left.length > 0 ? polar.change(left[r.which % left.length].id, r.to) : undefined;
                });
              case 'claim': {
                const token = `tok-${id}-${n}-${i}`;
                if (!(await store.setClaimToken(id, show.ownerId, token))) return 'no link';
                const claimed = await domains.handOver(id, token, show.ownerId === 'u1' ? 'u2' : 'u1');
                return typeof claimed === 'object' ? 'claimed' : claimed;
              }
            }
          };
        }
        history.push(...(await together(planned, round.turns, { renewedCallsLand: true })));
        const odd = history.find((line) => / threw: /.test(line));
        if (odd) wrong ||= odd;
        vi.setSystemTime(Date.now() + 5 * MINUTE);
      }
      history.push('calm');
      weather = 'calm';
      onTheirWay.push(...polar.ownEvents());
      for (let tries = 0; onTheirWay.length > 0; tries++) {
        if (tries > 200) { wrong ||= 'an event is never saved'; break; }
        vi.setSystemTime(Date.now() + 5 * MINUTE);
        history.push(await deliver(onTheirWay[tries % onTheirWay.length]));
      }
      const { plan } = (await store.getShow(id))!;
      const ownerId = await holder();
      const left = polar.notEnded();
      if (left.some((s) => buyerOf(s) !== ownerId)) wrong ||= 'somebody else pays for the show';
      if (left.length > 1) wrong ||= `the owner pays for ${left.length}`;
      if (canGoLive(plan) !== left.some((s) => s.status !== 'paused')) wrong ||= `the plan is ${plan.state}, and Polar has ${JSON.stringify(left.map((s) => [s.id, s.status]))}`;
      if (left.length === 1 && !(plan.state === planStateOf(left[0].status) && 'subscriptionId' in plan && plan.subscriptionId === left[0].id)) wrong ||= `the plan is ${JSON.stringify(plan)}, and Polar has ${left[0].id}, ${left[0].status}`;
      if (left[0]?.status === 'trialing' && !(plan.state === 'active' && plan.freeUntil)) wrong ||= 'the plan does not say it is free';
      expect(wrong, `${history.join('\n')}\n`).toBe('');
    }),
    { ...OVERLAP_RUNS, examples }
  );
}, TIMEOUT);
