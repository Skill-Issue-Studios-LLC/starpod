import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { errors } from '@polar-sh/sdk/2027-01';
import type { APIContext, APIRoute } from 'astro';
import { afterEach, beforeAll, beforeEach, expect, onTestFailed, test, vi } from 'vitest';

import { FeedError } from '../src/server/feed';
import { hue, type Show } from '../src/server/model';
import { canGoLive } from '../src/server/plan';
import { dice, HOUR, Lost, MINUTE, planStateOf, simulatedVercel, sdk, simulatedPolar, type PolarEvent, type Weather } from './simulated';

// On demand:
//   TOGETHER_SEEDS=300 pnpm --filter starpod-studio test tests/together.test.ts
//   TOGETHER_FROM=300 TOGETHER_SEEDS=300 pnpm --filter starpod-studio test tests/together.test.ts
//   TOGETHER_SEED=17 pnpm --filter starpod-studio test tests/together.test.ts
const SEEDS = Number(process.env.TOGETHER_SEEDS ?? 100);
const FROM = Number(process.env.TOGETHER_FROM ?? 0);
const ONE = process.env.TOGETHER_SEED;
const seeds = ONE ? [Number(ONE)] : Array.from({ length: SEEDS }, (_, i) => FROM + i + 1);
const STEPS = 40;
const PAST_LOCK_LEASE = 3 * MINUTE;
const LONGEST_RETRY_WAIT = 24 * HOUR;

/** One per show: the server caches what it read by address. */
const feedUrlOf = (id: string) => `https://feeds.example/${id}.xml`;
/** Where the show was imported from, before its feed moved. No new episode appears there. */
const oldFeedUrlOf = (id: string) => `https://old-feeds.example/${id}.xml`;

const settings = (id: string): Show['draft'] => ({
  blurb: 'b',
  description: 'd',
  people: [{ id: 'ada', name: 'Ada', bio: '', photo: 'ada.jpg', hosting: {}, exceptions: {} }],
  sponsors: [],
  platforms: {},
  rssFeed: feedUrlOf(id),
  theme: { accent: hue(292), mode: 'system' },
  analytics: true
});

type Running = { background: Promise<unknown>[]; cutOff: () => void };
const running = new AsyncLocalStorage<Running>();
vi.mock('@vercel/functions', () => ({
  waitUntil: (work: Promise<unknown>) => void running.getStore()!.background.push(work)
}));

vi.mock('@polar-sh/sdk/2027-01', async (original) => ({
  ...(await original<typeof import('@polar-sh/sdk/2027-01')>()),
  createPolar: () => sdk.polar
}));

let store: typeof import('../src/server/db/store');
let platform: typeof import('../src/server/platform').platform;
let deletion: typeof import('../src/server/delete-show');
let unrecorded: typeof import('../src/server/publish').unrecorded;
let routes: Record<'publish' | 'build' | 'webhook' | 'cron', APIRoute>;
let clear: () => Promise<void>;

beforeAll(async () => {
  for (const key of ['VERCEL_TOKEN', 'POLAR_ACCESS_TOKEN', 'RESEND_API_KEY', 'BLOB_READ_WRITE_TOKEN']) delete process.env[key];
  const migrations = resolve('drizzle');
  process.chdir(mkdtempSync(join(tmpdir(), 'starpod-together-')));
  process.env.TURSO_DATABASE_URL = ':memory:';
  process.env.CRON_SECRET = 'cron-secret';
  const { db } = await import('../src/server/db');
  await (await import('drizzle-orm/libsql/migrator')).migrate(db, { migrationsFolder: migrations });
  const { deployment, show, user } = await import('../src/server/db/schema');
  await db.insert(user).values({ id: 'u1', name: 'Ada', email: 'ada@example.com' });
  clear = async () => {
    await db.delete(deployment);
    await db.delete(show);
  };
  store = await import('../src/server/db/store');
  ({ platform } = await import('../src/server/platform'));
  deletion = await import('../src/server/delete-show');
  ({ unrecorded } = await import('../src/server/publish'));
  routes = {
    publish: (await import('../src/pages/api/shows/[id]/publish')).POST,
    build: (await import('../src/pages/api/shows/[id]/deployments/[deploymentId]')).GET,
    webhook: (await import('../src/pages/api/billing/webhook')).POST,
    cron: (await import('../src/pages/api/cron/feeds')).GET
  };
});

beforeEach(async () => {
  await clear();
  vi.useFakeTimers({ now: Date.parse('2026-12-22T12:00:00.000Z'), toFake: ['Date'] });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test.each(seeds)('show %i settles where its plan says, and its owner hears of a run of failures once', async (seed) => {
  const id = `show${seed}`;
  const draft = settings(id);
  const random = dice(seed);
  const { chance, pick, upTo } = random;
  const pass = (ms: number) => void vi.setSystemTime(Date.now() + ms);
  let weather: Weather = 'rough';
  let episodes = 1;
  const world = { dice: random, weather: () => weather, pass };
  const episodesIn = (feedUrl: string) => {
    if (feedUrl === feedUrlOf(id)) return episodes;
    if (feedUrl === oldFeedUrlOf(id)) return 1;
    throw new Error(`No feed is at ${feedUrl}`);
  };
  const host = simulatedVercel(world, episodesIn, () => running.getStore()!.cutOff());
  const polar = simulatedPolar(world, { showId: id, ownerId: 'u1' });
  const show = async () => (await store.getShow(id))!;

  const did: string[] = [];
  const wrong: string[] = [];
  const { error: say } = console;
  onTestFailed(() =>
    say(`TOGETHER_SEED=${seed} pnpm --filter starpod-studio test tests/together.test.ts\nShow ${seed} went through: ${did.join(', ')}`)
  );
  for (const method of ['warn', 'log'] as const) vi.spyOn(console, method).mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation((...said) => {
    const error = said.find((part) => part instanceof Error);
    if (!(error instanceof Lost || error instanceof FeedError || error instanceof errors.ResourceNotFound || /not revoking|behind its events/.test(String(error)))) wrong.push(`logged: ${said.join(' ')}`);
  });

  let feedFailures = 0;
  vi.stubGlobal('fetch', async (feedUrl: URL) => {
    if (weather === 'rough' && chance(0.1)) {
      feedFailures += 1;
      return new Response('', { status: 503 });
    }
    const count = episodesIn(feedUrl.href);
    const items = Array.from({ length: count }, (_, i) => `<item><guid>ep-${count - i}</guid><title>One</title></item>`);
    return new Response(`<rss><channel><title>Fixture</title>${items.join('')}</channel></rss>`);
  });

  const runToEndOrLimit = async (route: APIRoute, request: Request, params = {}) => {
    let cutOff = () => {};
    const limit = new Promise<undefined>((done) => {
      cutOff = () => done(undefined);
    });
    const background: Promise<unknown>[] = [];
    const locals = { signedIn: { user: { id: 'u1', email: 'ada@example.com' } } };
    const context = { request, params, locals, url: new URL(request.url) } as unknown as APIContext;
    let ended = false;
    const response = await Promise.race([running.run({ background, cutOff }, async () => route(context)), limit]);
    const rest = async () => {
      while (background.length > 0) await background.shift();
      ended = true;
    };
    if (response) await Promise.race([rest(), limit]);
    if (!ended) {
      did.push('(cut off)');
      pass(PAST_LOCK_LEASE);
    }
    return response;
  };
  const at = (path: string, init?: RequestInit) => new Request(`https://starpod.dev/api/${path}`, init);

  const sent: PolarEvent[] = [];
  const onTheirWay: PolarEvent[] = [];
  const unsaved = new Set<PolarEvent>();
  const deliver = async (event: PolarEvent) => {
    const response = await runToEndOrLimit(routes.webhook, polar.request(event));
    if (response?.status !== 204) return void did.push(`(${event.type} refused)`);
    unsaved.delete(event);
    did.push(`(${event.type} of ${event.data.id} saved)`);
    // Polar may send it again all the same.
    if (weather !== 'rough' || chance(0.8)) onTheirWay.splice(0, Infinity, ...onTheirWay.filter((e) => e !== event));
  };
  const happens = async (event: PolarEvent) => {
    sent.push(event);
    onTheirWay.push(event);
    unsaved.add(event);
    if (chance(0.3)) did.push(`(${event.type} held up)`);
    else await deliver(event);
  };
  const change = async (status: Parameters<typeof polar.change>[1]) => {
    const notEnded = polar.notEnded();
    if (notEnded.length > 0) {
      const event = polar.change(pick(notEnded).id, status);
      if (event) await happens(event);
    }
  };

  const maybeOvertakenByAnotherChange = async () => {
    if (weather !== 'rough' || !chance(0.3)) return;
    pass(1000);
    await change(pick(['active', 'paused', 'canceled']));
  };

  for (const [name, method] of Object.entries(host.hosting)) {
    vi.spyOn(platform.hosting, name as 'deploy').mockImplementation(method as typeof host.hosting.deploy);
  }
  for (const name of ['checkoutSubscription', 'setFreeDays', 'checkoutState', 'boughtWith', 'readSubscriptions', 'openSubscriptions', 'revokeSubscription'] as const) {
    vi.spyOn(platform.billing, name).mockImplementation(polar.billing[name] as never);
  }
  vi.spyOn(platform.billing, 'parseWebhook').mockImplementation(async (request) => {
    const event = await polar.billing.parseWebhook(request);
    await maybeOvertakenByAnotherChange();
    return event;
  });

  const emails = new Map<string, { offline: boolean; worked: number }>();
  vi.spyOn(platform.mailer, 'sendRebuildFailing').mockImplementation(async (_to, notice) => {
    // Resend drops a second one of the same name.
    if (!emails.has(notice.id)) {
      did.push('(email)');
      const last = [...emails.values()].at(-1);
      const email = { offline: notice.offline, worked: host.worked() };
      emails.set(notice.id, email);
      if (email.offline !== Boolean(host.served()?.offline)) wrong.push(`an email said offline: ${email.offline}`);
      if (last?.worked === email.worked) wrong.push('a second email in one run of failures');
    }
    if (weather !== 'rough') return;
    const polarSendsOneAgainMeanwhile = chance(0.5);
    if (polarSendsOneAgainMeanwhile) await deliver(pick(sent));
    if (chance(0.1)) throw new Lost('The mailer’s answer was lost');
  });

  const publish = async () => {
    const { plan } = await show();
    const feedFailuresBefore = feedFailures;
    const request = at(`shows/${id}/publish`, { method: 'POST', body: JSON.stringify(draft) });
    const response = await runToEndOrLimit(routes.publish, request, { id }).catch((error: unknown) => {
      if (!(error instanceof Lost || error instanceof errors.ResourceNotFound || /not revoking|behind its events/.test(String(error)))) throw error;
    });
    if (plan.state === 'paused') {
      expect(response?.status, 'a paused subscription is not sold again').toBe(409);
      return;
    }
    if (!canGoLive(plan)) {
      if (!response) return;
      if (response.status === 409 && polar.notEnded().some((s) => s.status === 'paused')) return;
      expect(response.status, 'a show that is not paid for gets a checkout').toBe(200);
      const { checkout } = (await response.json()) as { checkout: string };
      if (checkout.endsWith('?subscribed=1')) {
        did.push('(waits)');
        const starts = canGoLive((await show()).plan) || unsaved.size > 0 || polar.beingPaid();
        expect(starts, 'an owner waits only for a plan that has started or will').toBe(true);
        return;
      }
      if (chance(0.2)) return void did.push('(not paid)');
      if (weather === 'rough' && chance(0.1)) return void did.push(polar.startToBuy(checkout) ? '(paying)' : '(no longer payable)');
      const event = polar.buy(checkout);
      if (!event) return void did.push('(no longer payable)');
      did.push('(paid)');
      await happens(event);
      return;
    }
    const hostGaveNoAnswer = !response;
    if (hostGaveNoAnswer) return;
    expect(response.status, 'a paid show builds, unless its feed fails').toBe(feedFailures > feedFailuresBefore ? 422 : 202);
  };
  const bankAnswers = async (paid: boolean) => {
    if (!polar.beingPaid()) return;
    const event = polar.finishBuying(paid);
    did.push(paid ? '(bank paid)' : '(bank refused)');
    if (event) await happens(event);
  };
  const hour = async () => {
    pass(HOUR);
    const response = await runToEndOrLimit(routes.cron, at('cron/feeds', { headers: { authorization: 'Bearer cron-secret' } }));
    if (response) expect(response.status).toBe(200);
  };
  const actions = {
    hour,
    publish,
    'settings page polls': async () => {
      const [last] = await store.deploymentsOf(id);
      if (last) await runToEndOrLimit(routes.build, at(`shows/${id}/deployments/${last.id}`), { id, deploymentId: last.id });
    },
    episode: async () => void (episodes += 1),
    pause: () => change('paused'),
    resume: () => change('active'),
    'cancel at period end': async () => {
      const on = polar.goingOn();
      if (on.length > 0) polar.cancelAtPeriodEnd(pick(on).id);
    },
    'second payment': async () => {
      if (!polar.everSold()) return;
      await happens(polar.sellAnother());
    },
    'late payment': () => change('past_due'),
    end: () => change('canceled'),
    'late event': async () => {
      if (onTheirWay.length > 0) await deliver(pick(onTheirWay));
    }
  };
  const likely: (keyof typeof actions)[] = [
    ...['hour', 'hour', 'hour', 'hour', 'hour', 'hour', 'publish', 'publish', 'publish', 'settings page polls', 'settings page polls', 'episode', 'episode'] as const,
    ...['pause', 'resume', 'late payment', 'end', 'late event', 'late event', 'second payment', 'cancel at period end'] as const
  ];

  const revokedEvents = async () => {
    for (const event of polar.ownEvents()) await happens(event);
  };
  const planFollowsPolar = async () => {
    await revokedEvents();
    if (unsaved.size > 0) return;
    const { plan } = await show();
    expect(polar.goingOn().map((s) => s.id), 'no show keeps two').toHaveLength(Math.min(1, polar.goingOn().length));
    const notEnded = polar.notEnded();
    const paid = notEnded.some((s) => s.status !== 'paused');
    expect(canGoLive(plan), 'the show may go live while a subscription is paid for').toBe(paid);
    if (notEnded.length === 0) {
      expect(plan.state, 'nothing is left of the plan').toBe(polar.everSold() ? 'canceled' : 'trial');
    } else if (notEnded.length === 1) {
      const [{ id: subscriptionId, status }] = notEnded;
      expect(plan, 'the plan is the one subscription that Polar has').toMatchObject({ state: planStateOf(status), subscriptionId });
    } else {
      expect(notEnded.map((s) => s.id), 'the plan is one of those that Polar has').toContain('subscriptionId' in plan && plan.subscriptionId);
    }
  };

  await store.saveShow({
    id,
    ownerId: 'u1',
    slug: id,
    feed: { url: oldFeedUrlOf(id), title: 'Fixture', description: '', people: [], fingerprint: 'g:1' },
    draft,
    published: null,
    publication: null,
    projectId: null,
    claimToken: null,
    plan: { state: 'trial' }
  });
  did.push('publish');
  await publish();
  for (let step = 0; step < STEPS; step++) {
    pass(MINUTE + upTo(12 * MINUTE));
    const action = pick(likely);
    did.push(action);
    await actions[action]();
    if (chance(0.7)) await bankAnswers(chance(0.7));
    await planFollowsPolar();
    expect(wrong.join('\n')).toBe('');
  }

  await bankAnswers(true);
  did.push('calm');
  weather = 'calm';
  while (onTheirWay.length > 0) {
    await deliver(pick(onTheirWay));
    await revokedEvents();
  }
  await planFollowsPolar();
  expect(unsaved.size).toBe(0);
  expect(polar.goingOn().length, 'no show keeps two').toBeLessThan(2);
  pass(LONGEST_RETRY_WAIT);
  for (let i = 0; i < 5; i++) await hour();
  expect(wrong.join('\n')).toBe('');

  const { plan, publication } = await show();
  const recorded = (await store.deploymentsOf(id)).filter((d) => !unrecorded(d.id));
  const byId = (a: { id: string }, b: { id: string }) => a.id.localeCompare(b.id);
  expect(
    recorded.map((d) => ({ id: d.id, state: d.state, offline: Boolean(d.offline) })).sort(byId),
    'Studio has the builds that the host has'
  ).toEqual(host.builds.map(({ id, state, offline }) => ({ id, state, offline })).sort(byId));
  const served = host.served();
  if (!canGoLive(plan)) {
    expect(served?.offline ?? true, 'a show whose plan is not live is offline').toBe(true);
    did.push('delete');
    const mayGo = plan.state !== 'paused';
    expect(await deletion.deleteForOwner(await show()), 'a show goes unless its subscription can bill again').toBe(mayGo);
    if (mayGo) {
      expect(await store.getShow(id)).toBeUndefined();
      expect(host.builds, 'its builds go with it').toEqual([]);
      expect(polar.goingOn(), 'nothing bills for it').toEqual([]);
      // Polar sends old events again, and the hourly pass goes on.
      for (const event of sent.slice(-3)) await deliver(event);
      await hour();
      expect(await store.deploymentsOf(id), 'nothing puts any of it back').toEqual([]);
      expect(host.builds).toEqual([]);
    }
    expect(wrong.join('\n')).toBe('');
    return;
  }
  if (!publication) return;
  const record = recorded.find((d) => d.id === served?.id);
  expect(record?.state === 'ready' && record.publishes?.build, 'a live show serves its published build').toBe(publication.build);
  expect(served?.episodes, 'a live show has its newest episode').toBe(episodes);

  did.push('failing');
  weather = 'failing';
  episodes += 1;
  const before = emails.size;
  for (let i = 0; i < 8; i++) await hour();
  expect(wrong.join('\n')).toBe('');
  expect(emails.size - before, 'the owner hears once that new episodes don’t appear').toBe(1);
});
