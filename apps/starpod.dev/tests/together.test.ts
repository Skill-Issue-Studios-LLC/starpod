import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import type { APIContext } from 'astro';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';

import { parseFeed } from '../src/server/feed';
import { hue, type Show } from '../src/server/model';
import { polarBilling, type Subscriptions } from '../src/server/platform/polar-billing';
import { delivery, secret } from './polar-webhook';

// Publishing, billing, failing rebuilds and deletion on one show, in random
// orders, against a host that knows which build visitors get. Studio can't
// know that: it goes by the target the host names, which may be a build that
// failed. Polar's events are held up and sent again, two are handled at once,
// and its lookup lags behind.
const migrations = resolve('drizzle');
let store: typeof import('../src/server/db/store');
let billing: typeof import('../src/server/billing');
let publish: typeof import('../src/server/publish');
let deletion: typeof import('../src/server/delete-show');
let cron: typeof import('../src/pages/api/cron/feeds');
let platform: typeof import('../src/server/platform').platform;

// What the hourly pass leaves running: the emails to the owner.
const left: Promise<unknown>[] = [];
vi.mock('@vercel/functions', () => ({ waitUntil: (work: Promise<unknown>) => void left.push(work) }));

let episodes = 1;
let title = 'One';
const feed = () =>
  `<rss><channel><title>Fixture</title>${Array.from({ length: episodes }, (_, i) => `<item><guid>ep-${episodes - i}</guid><title>${title}</title></item>`).join('')}</channel></rss>`;

beforeAll(async () => {
  for (const key of ['VERCEL_TOKEN', 'POLAR_ACCESS_TOKEN', 'RESEND_API_KEY', 'BLOB_READ_WRITE_TOKEN']) delete process.env[key];
  process.chdir(mkdtempSync(join(tmpdir(), 'starpod-together-')));
  process.env.TURSO_DATABASE_URL = 'file:test.db';
  process.env.CRON_SECRET = 'cron-secret';
  vi.stubGlobal('fetch', async () => new Response(feed()));
  const { db } = await import('../src/server/db');
  await (await import('drizzle-orm/libsql/migrator')).migrate(db, { migrationsFolder: migrations });
  const { user } = await import('../src/server/db/schema');
  await db.insert(user).values({ id: 'u1', name: 'Ada', email: 'ada@example.com' });
  store = await import('../src/server/db/store');
  billing = await import('../src/server/billing');
  publish = await import('../src/server/publish');
  deletion = await import('../src/server/delete-show');
  cron = await import('../src/pages/api/cron/feeds');
  ({ platform } = await import('../src/server/platform'));
});

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2026-12-22T12:00:00.000Z'), toFake: ['Date'] });
  for (const method of ['error', 'warn', 'log'] as const) vi.spyOn(console, method).mockImplementation(() => {});
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

type Built = { id: string; state: 'building' | 'ready' | 'failed'; ref?: string; offline: boolean; works: boolean; settlesAt: number };

/** Vercel, for one show: each production build that turns ready takes over the domains. */
function simulatedHost(slug: string) {
  const builds: Built[] = [];
  const wrong: string[] = [];
  let served: string | undefined;
  const next = { works: true, takes: MINUTE, cutOff: false };

  const settle = () => {
    const due = builds.filter((b) => b.state === 'building' && b.settlesAt <= Date.now()).sort((a, b) => a.settlesAt - b.settlesAt);
    for (const b of due) {
      b.state = b.works ? 'ready' : 'failed';
      if (b.works) served = b.id;
    }
  };
  const start = async (offline: boolean, ref?: string) => {
    const id = `dpl_${crypto.randomUUID().slice(0, 8)}`;
    builds.push({ id, state: 'building', ref, offline, works: next.works, settlesAt: Date.now() + next.takes });
    // The function reached its time limit: the host has the build, and nothing after this line runs.
    if (next.cutOff) return new Promise<never>(() => {});
    return { id, url: `https://${id}.example` };
  };
  const { hosting } = platform;
  vi.spyOn(hosting, 'deploy').mockImplementation((_project, _files, _target, ref) => start(false, ref));
  vi.spyOn(hosting, 'takeOffline').mockImplementation((_project, ref) => start(true, ref));
  vi.spyOn(hosting, 'findDeployment').mockImplementation(async (_project, ref) => builds.find((b) => b.ref === ref) ?? null);
  vi.spyOn(hosting, 'deploymentStatus').mockImplementation(async (id) => {
    settle();
    const state = builds.find((b) => b.id === id)?.state ?? 'failed';
    return state === 'ready' ? { state, url: `https://${id}.example` } : state === 'building' ? { state } : { state: 'error', message: 'exit code 1' };
  });
  vi.spyOn(hosting, 'productionDeployment').mockImplementation(async () => {
    settle();
    const newest = builds.at(-1);
    if (!newest) return null;
    return newest.state === 'ready' ? { id: served!, state: 'ready' } : { id: newest.id, state: newest.state };
  });
  vi.spyOn(hosting, 'deleteProject').mockImplementation(async ({ slug: deleted }, fence) => {
    await fence();
    // The hourly pass looks for what is left of the shows before this one, too.
    if (deleted !== slug) return;
    builds.length = 0;
    served = undefined;
  });
  return {
    builds,
    wrong,
    next,
    served: () => (settle(), builds.find((b) => b.id === served))
  };
}

type Status = 'active' | 'past_due' | 'paused' | 'canceled';
const EVENT = { active: 'active', past_due: 'past_due', paused: 'paused', canceled: 'revoked' } as const;

/** Polar, for one show: each change of a subscription makes an event with a copy of it. */
function simulatedPolar(showId: string, lags: () => boolean) {
  const subscription = (id: string) => {
    const at = new Date(Date.now()).toISOString();
    return { id, status: 'active' as Status, started_at: at, created_at: at, modified_at: at, metadata: { showId, ownerId: 'u1' } };
  };
  let now = [subscription('sub_1')];
  /** What a replica that lags still answers: everything as it was before the last change. */
  let before = now;
  const answer = () => (lags() ? before : now);
  const subscriptions: Pick<Subscriptions, 'get' | 'list'> = {
    get: async (id) => answer().find((s) => s.id === id) ?? now.find((s) => s.id === id)!,
    list: async ({ status }) => ({ items: answer().filter((s) => (status as string[]).includes(s.status)) })
  };
  const { parseWebhook } = polarBilling({
    accessToken: 'unused',
    webhookSecret: secret,
    environment: 'sandbox',
    subscriptions: subscriptions as Subscriptions
  });
  return {
    newest: () => now.at(-1)!,
    change(status: Status) {
      before = now;
      now = now.map((s, i) => (i === now.length - 1 ? { ...s, status, modified_at: new Date(Date.now()).toISOString() } : s));
      return { type: `subscription.${EVENT[status]}`, data: now.at(-1)! };
    },
    buy() {
      before = now;
      now = [...now, subscription(`sub_${now.length + 1}`)];
      return { type: 'subscription.active', data: now.at(-1)! };
    },
    read: async (event: PolarEvent) => (await parseWebhook(delivery(event)))!
  };
}
type PolarEvent = { type: string; data: { id: string } };

const settings: Show['draft'] = {
  blurb: 'b',
  description: 'd',
  people: [{ id: 'ada', name: 'Ada', bio: '', photo: 'ada.jpg', hosting: {}, exceptions: {} }],
  sponsors: [],
  platforms: {},
  rssFeed: 'https://example.com/feed.xml',
  theme: { accent: hue(292), mode: 'system' },
  analytics: true
};

/** Repeatable random numbers from 0 to 1. */
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let n = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  n = (n + Math.imul(n ^ (n >>> 7), 61 | n)) ^ n;
  return ((n ^ (n >>> 14)) >>> 0) / 2 ** 32;
};

const STEPS = 40;
// More on demand, such as TOGETHER_SEEDS=1000.
const SEEDS = Number(process.env.TOGETHER_SEEDS ?? 20);

test(
  'whatever happens to a show, its owner hears of a run of failures once, and it settles where its plan says',
  { timeout: 60_000 + SEEDS * 5_000 },
  async () => {
    for (let seed = 1; seed <= SEEDS; seed++) {
      const id = `show${seed}`;
      const roll = random(seed);
      const pick = <T,>(from: T[]): T | undefined => from[Math.floor(roll() * from.length)];
      const pass = (ms: number) => vi.setSystemTime(Date.now() + ms);
      const host = simulatedHost(id);
      const did: string[] = [];
      const show = async () => (await store.getShow(id))!;
      const explain = (what: string) => `seed ${seed}: ${what}\nafter ${did.join(', ')}`;
      let upToDate = false;
      const polar = simulatedPolar(id, () => !upToDate && roll() < 0.3);
      const onTheirWay: PolarEvent[] = [];
      const unsaved = new Set<PolarEvent>();
      /** Once every change has been saved, however old what came after it, the plan is as Polar has it. */
      const followsPolar = async () => {
        if (unsaved.size > 0) return;
        const { id: subscriptionId, status: state } = polar.newest();
        // Of several that ended, any may be the one a canceled plan names.
        const expected = state === 'canceled' ? { state } : { state, subscriptionId };
        expect((await show()).plan, explain('the plan is as Polar has the subscription')).toMatchObject(expected);
      };
      let told: string | undefined;
      vi.spyOn(platform.mailer, 'sendRebuildFailing').mockImplementation(async (_email, { offline }) => {
        if (offline !== Boolean(host.served()?.offline)) host.wrong.push(`an email that says offline is ${offline}`);
        const builds = (await store.deploymentsOf(id)).filter((d) => d.target === 'production');
        const since = builds.slice(0, builds.findIndex((d) => d.id === told));
        // A production build that worked ends the run of failures.
        if (told && !since.some((d) => d.state === 'ready')) host.wrong.push('a second email in one run of failures');
        told = builds.find((d) => d.state === 'error')?.id;
        // A billing event that comes in while it is sent has the site looked at again.
        if (roll() < 0.5) await billing.syncAfterBilling(id);
      });

      episodes = 1;
      title = 'One';
      await store.saveShow({
        id,
        ownerId: 'u1',
        slug: id,
        feed: { url: settings.rssFeed, title: 'Fixture', description: '', people: [], fingerprint: 'g:1' },
        draft: settings,
        published: null,
        publication: null,
        projectId: null,
        claimToken: null,
        plan: { state: 'active', subscriptionId: 'sub_1' }
      });

      const hourly = async () => {
        const request = new Request('http://localhost/api/cron/feeds', { headers: { authorization: 'Bearer cron-secret' } });
        await publish.refreshBuildingDeployments();
        expect((await cron.GET({ request } as unknown as APIContext)).status).toBe(200);
        await Promise.all(left.splice(0));
      };
      const bill = async (event: PolarEvent) => {
        onTheirWay.push(event);
        unsaved.add(event);
        if (roll() < 0.3) did.push(`(${event.type} held up)`);
        else await arrives(event);
      };
      const change = async (status: Status) => {
        // An ended one changes no more.
        if (polar.newest().status !== 'canceled') await bill(polar.change(status));
      };
      const arrives = async (event: PolarEvent) => {
        // Polar may send it again all the same.
        if (roll() < 0.8) onTheirWay.splice(onTheirWay.indexOf(event), 1);
        const read = await polar.read(event);
        did.push(`(${event.type} of ${event.data.id} read)`);
        // Another change is made and handled while this one waits to be saved.
        if (roll() < 0.3) {
          pass(1000);
          await change(pick<Status>(['active', 'paused', 'canceled'])!);
        }
        await billing.handleBillingEvent(read);
        unsaved.delete(event);
        did.push(`(${event.type} of ${event.data.id} saved)`);
        // Polar has its answer. The site follows, unless the function is cut off first.
        host.next.cutOff = roll() < 0.2;
        const synced = billing.syncAfterBilling(id);
        await (host.next.cutOff ? Promise.race([synced, new Promise((done) => setTimeout(done, 40))]) : synced);
        if (host.next.cutOff) {
          did.push('(cut off)');
          // Past the lease of the lock it left behind.
          pass(3 * MINUTE);
        }
        host.next.cutOff = false;
      };

      const actions: Record<string, () => Promise<unknown>> = {
        hour: async () => (pass(HOUR), hourly()),
        poll: publish.refreshBuildingDeployments,
        publish: async () => publish.deploy(await show(), settings).catch(() => {}),
        episode: async () => void (episodes += 1),
        edit: async () => void (title = `Edited ${did.length}`),
        pause: () => change('paused'),
        resume: () => change('active'),
        'late payment': () => change('past_due'),
        end: () => change('canceled'),
        'late event': async () => {
          const event = pick(onTheirWay);
          if (event) await arrives(event);
        },
        'buy again': async () => {
          if (polar.newest().status === 'canceled' && (await show()).plan.state === 'canceled') await bill(polar.buy());
        }
      };
      const likely = [
        ...Array.from({ length: 6 }, () => 'hour'),
        'poll', 'poll', 'publish', 'publish', 'episode', 'episode', 'edit', 'edit',
        'pause', 'resume', 'late payment', 'late event', 'late event', 'end', 'buy again', 'buy again'
      ];

      await publish.deploy(await show(), settings);
      for (let step = 0; step < STEPS; step++) {
        pass(MINUTE + Math.floor(roll() * 12 * MINUTE));
        Object.assign(host.next, { works: roll() < 0.4, takes: pick([MINUTE / 2, MINUTE, 5 * MINUTE])! });
        const action = pick(likely)!;
        did.push(action);
        await actions[action]();
        await followsPolar();
        expect(host.wrong, explain('went wrong')).toEqual([]);
      }

      // Left alone, with builds that work, the site is where its plan says.
      Object.assign(host.next, { works: true, takes: MINUTE });
      upToDate = true;
      while (onTheirWay.length > 0) await arrives(pick(onTheirWay)!);
      await followsPolar();
      // A day and a bit: a rebuild that kept failing waits up to 24 hours.
      for (let i = 0; i < 27; i++) {
        pass(HOUR);
        await hourly();
      }
      expect(host.wrong, explain('went wrong')).toEqual([]);
      const last = await show();
      const live = last.plan.state === 'active' || last.plan.state === 'past_due';
      const records = await store.deploymentsOf(id);
      if (live && last.publication) {
        const record = records.find((d) => d.id === host.served()?.id);
        expect(record?.state === 'ready' && record.publishes?.build, explain('a live show serves its published build')).toBe(last.publication.build);
        expect(last.feed.fingerprint, explain('a live show is built from its feed as it is now')).toBe(parseFeed(feed(), '').fingerprint);
      } else if (!live && host.served()) {
        expect(host.served()?.offline, explain('a show whose plan is not live is offline')).toBe(true);
      }

      const ended = last.plan.state === 'canceled';
      expect(await deletion.deleteForOwner(last), explain('only an ended plan lets the show go')).toBe(ended);
      expect(host.builds.length === 0, explain('its builds go with it')).toBe(ended);
      // Out of the next show's hourly passes.
      if (!ended) {
        await store.updateShow(id, { plan: { state: 'canceled', subscriptionId: 'sub_x' } });
        await deletion.deleteForOwner((await show())!);
      }
      vi.restoreAllMocks();
      for (const method of ['error', 'warn', 'log'] as const) vi.spyOn(console, method).mockImplementation(() => {});
    }
  }
);
