import { AsyncLocalStorage } from 'node:async_hooks';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import type { APIContext, APIRoute } from 'astro';
import { afterEach, beforeAll, beforeEach, expect, onTestFailed, test, vi } from 'vitest';

import { FeedError } from '../src/server/feed';
import { hue, type Show } from '../src/server/model';
import { canGoLive } from '../src/server/plan';
import { dice, HOUR, Lost, MINUTE, simulatedHost, simulatedPolar, type PolarEvent, type Weather } from './simulated';

// Random shows go through payment, pausing, feed checks, builds and lost
// answers in random orders, by way of the routes that the owner, Polar and
// the cron call. Then the store has to agree with the host and with Polar.
//
//   TOGETHER_SEEDS=300 pnpm --filter starpod.dev test tests/together.test.ts   300 shows
//   TOGETHER_SEED=26 pnpm --filter starpod.dev test tests/together.test.ts     show 26 again
const SEEDS = Number(process.env.TOGETHER_SEEDS ?? 100);
const ONE = process.env.TOGETHER_SEED;
const seeds = ONE ? [Number(ONE)] : Array.from({ length: SEEDS }, (_, i) => i + 1);
const STEPS = 40;

const settings = (id: string): Show['draft'] => ({
  blurb: 'b',
  description: 'd',
  people: [{ id: 'ada', name: 'Ada', bio: '', photo: 'ada.jpg', hosting: {}, exceptions: {} }],
  sponsors: [],
  platforms: {},
  // Its own, since the server keeps what it read of a feed for a while.
  rssFeed: `https://feeds.example/${id}.xml`,
  theme: { accent: hue(292), mode: 'system' },
  analytics: true
});

/** A request in progress: what it leaves running, and what ends it at its time limit. */
type Running = { left: Promise<unknown>[]; cutOff: () => void };
const running = new AsyncLocalStorage<Running>();
vi.mock('@vercel/functions', () => ({
  waitUntil: (work: Promise<unknown>) => void running.getStore()!.left.push(work)
}));

let store: typeof import('../src/server/db/store');
let platform: typeof import('../src/server/platform').platform;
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
  const host = simulatedHost(world, () => episodes, () => running.getStore()!.cutOff());
  const polar = simulatedPolar(world, { showId: id, ownerId: 'u1' });
  const show = async () => (await store.getShow(id))!;

  const did: string[] = [];
  const wrong: string[] = [];
  const { error: say } = console;
  onTestFailed(() =>
    say(`TOGETHER_SEED=${seed} pnpm --filter starpod.dev test tests/together.test.ts\nShow ${seed} went through: ${did.join(', ')}`)
  );
  for (const method of ['warn', 'log'] as const) vi.spyOn(console, method).mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation((...said) => {
    const error = said.find((part) => part instanceof Error);
    if (!(error instanceof Lost || error instanceof FeedError)) wrong.push(`logged: ${said.join(' ')}`);
  });

  vi.stubGlobal('fetch', async () => {
    if (weather === 'rough' && chance(0.1)) return new Response('', { status: 503 });
    const items = Array.from({ length: episodes }, (_, i) => `<item><guid>ep-${episodes - i}</guid><title>One</title></item>`);
    return new Response(`<rss><channel><title>Fixture</title>${items.join('')}</channel></rss>`);
  });

  /** Runs a request, and what it leaves running, to the end or to its time limit. */
  const run = async (route: APIRoute, request: Request, params = {}) => {
    let cutOff = () => {};
    const limit = new Promise<undefined>((done) => {
      cutOff = () => done(undefined);
    });
    const left: Promise<unknown>[] = [];
    const locals = { signedIn: { user: { id: 'u1', email: 'ada@example.com' } } };
    const context = { request, params, locals, url: new URL(request.url) } as unknown as APIContext;
    let ended = false;
    const response = await Promise.race([running.run({ left, cutOff }, async () => route(context)), limit]);
    const rest = async () => {
      while (left.length > 0) await left.shift();
      ended = true;
    };
    if (response) await Promise.race([rest(), limit]);
    if (!ended) {
      did.push('(cut off)');
      // Past the lease of any lock it left behind.
      pass(3 * MINUTE);
    }
    return response;
  };
  const at = (path: string, init?: RequestInit) => new Request(`https://starpod.dev/api/${path}`, init);

  const sent: PolarEvent[] = [];
  const onTheirWay: PolarEvent[] = [];
  const unsaved = new Set<PolarEvent>();
  const deliver = async (event: PolarEvent) => {
    const response = await run(routes.webhook, polar.request(event));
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
    // An ended one changes no more.
    const going = polar.going();
    if (going.length > 0) await happens(polar.change(pick(going).id, status));
  };

  for (const [name, method] of Object.entries(host.hosting)) {
    vi.spyOn(platform.hosting, name as 'deploy').mockImplementation(method as typeof host.hosting.deploy);
  }
  vi.spyOn(platform.billing, 'checkoutSubscription').mockResolvedValue({ id: 'cs_1', url: 'https://polar.example/cs_1' });
  vi.spyOn(platform.billing, 'parseWebhook').mockImplementation(async (request) => {
    const event = await polar.parseWebhook(request);
    // Another change is made and handled while this one waits to be saved.
    if (weather === 'rough' && chance(0.3)) {
      pass(1000);
      await change(pick(['active', 'paused', 'canceled']));
    }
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
    // Polar sends something again while the email goes out, so the site is looked at again.
    if (chance(0.5)) await deliver(pick(sent));
    if (chance(0.1)) throw new Lost('The mailer’s answer was lost');
  });

  const publish = async () => {
    const request = at(`shows/${id}/publish`, { method: 'POST', body: JSON.stringify(draft) });
    const response = await run(routes.publish, request, { id }).catch((error: unknown) => {
      if (!(error instanceof Lost)) throw error;
    });
    if (response?.status !== 200) return;
    did.push('(paid)');
    await happens(polar.buy());
  };
  const hour = async () => {
    pass(HOUR);
    const response = await run(routes.cron, at('cron/feeds', { headers: { authorization: 'Bearer cron-secret' } }));
    if (response) expect(response.status).toBe(200);
  };
  const actions = {
    hour,
    publish,
    // The settings page asks how the last build is doing.
    look: async () => {
      const [last] = await store.deploymentsOf(id);
      if (last) await run(routes.build, at(`shows/${id}/deployments/${last.id}`), { id, deploymentId: last.id });
    },
    episode: async () => void (episodes += 1),
    pause: () => change('paused'),
    resume: () => change('active'),
    'late payment': () => change('past_due'),
    end: () => change('canceled'),
    'late event': async () => {
      if (onTheirWay.length > 0) await deliver(pick(onTheirWay));
    }
  };
  const likely: (keyof typeof actions)[] = [
    ...['hour', 'hour', 'hour', 'hour', 'hour', 'hour', 'publish', 'publish', 'publish', 'look', 'look', 'episode', 'episode'] as const,
    ...['pause', 'resume', 'late payment', 'end', 'late event', 'late event'] as const
  ];

  /** Once Polar's changes have all been saved, in whatever order, the plan is as Polar has it. */
  const followsPolar = async () => {
    if (unsaved.size > 0) return;
    const { plan } = await show();
    const going = polar.going();
    const paid = going.some((s) => s.status !== 'paused');
    expect(canGoLive(plan), 'the show may go live while a subscription is paid for').toBe(paid);
    // Of several, the plan may name an older one until its next event.
    if (going.length === 1) {
      const [{ id: subscriptionId, status: state }] = going;
      expect(plan, 'the plan is the one subscription that Polar has').toMatchObject({ state, subscriptionId });
    } else if (going.length === 0) {
      expect(plan.state, 'nothing is left of the plan').toBe(polar.sold() ? 'canceled' : 'trial');
    }
  };

  await store.saveShow({
    id,
    ownerId: 'u1',
    slug: id,
    feed: { url: draft.rssFeed, title: 'Fixture', description: '', people: [], fingerprint: 'g:1' },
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
    await followsPolar();
    expect(wrong.join('\n')).toBe('');
  }

  did.push('calm');
  weather = 'calm';
  while (onTheirWay.length > 0) await deliver(pick(onTheirWay));
  await followsPolar();
  // A rebuild that kept failing waits up to a day.
  pass(24 * HOUR);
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
