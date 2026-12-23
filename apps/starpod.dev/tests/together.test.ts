import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import type { APIContext } from 'astro';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';

import { parseFeed } from '../src/server/feed';
import { hue, type Show } from '../src/server/model';
import type { HostBuild } from '../src/server/platform/types';

// Publishing, billing, failing rebuilds, cleanup and deletion on one show, in
// random orders, against a host that knows which build visitors get. Studio
// can't know that: it goes by the target the host names, which may be a build
// that failed.
const migrations = resolve('drizzle');
let store: typeof import('../src/server/db/store');
let billing: typeof import('../src/server/billing');
let publish: typeof import('../src/server/publish');
let deletion: typeof import('../src/server/delete-show');
let cron: typeof import('../src/pages/api/cron/feeds');
let platform: typeof import('../src/server/platform').platform;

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

type Built = HostBuild & { offline: boolean; works: boolean; settlesAt: number };

/** Vercel, for one show: each production build that turns ready takes over the domains. */
function simulatedHost() {
  const builds: Built[] = [];
  const wrong: string[] = [];
  let served: string | undefined;
  let movingUntil = 0;
  const next = { works: true, takes: MINUTE, cutOff: false, deletes: true };

  const settle = () => {
    const due = builds.filter((b) => b.state === 'building' && b.settlesAt <= Date.now()).sort((a, b) => a.settlesAt - b.settlesAt);
    for (const b of due) {
      b.state = b.works ? 'ready' : 'failed';
      if (!b.works) continue;
      b.readyAt = b.settlesAt;
      if (b.target === 'production') served = b.id;
    }
  };
  const start = async (offline: boolean, ref?: string) => {
    const id = `dpl_${crypto.randomUUID().slice(0, 8)}`;
    const createdAt = Date.now();
    builds.push({ id, target: 'production', state: 'building', createdAt, ref, offline, works: next.works, settlesAt: createdAt + next.takes });
    // The function reached its time limit: the host has the build, and nothing after this line runs.
    if (next.cutOff) return new Promise<never>(() => {});
    return { id, url: `https://${id}.example` };
  };
  const { hosting } = platform;
  vi.spyOn(hosting, 'deploy').mockImplementation((_project, _files, _target, ref) => start(false, ref));
  vi.spyOn(hosting, 'takeOffline').mockImplementation(() => start(true));
  vi.spyOn(hosting, 'findDeployment').mockImplementation(async (_project, ref) => builds.find((b) => b.ref === ref) ?? null);
  vi.spyOn(hosting, 'listDeployments').mockImplementation(async () => (settle(), builds.map((b) => ({ ...b }))));
  vi.spyOn(hosting, 'deploymentStatus').mockImplementation(async (id) => {
    settle();
    const state = builds.find((b) => b.id === id)?.state ?? 'failed';
    return state === 'ready' ? { state, url: `https://${id}.example` } : state === 'building' ? { state } : { state: 'error', message: 'exit code 1' };
  });
  vi.spyOn(hosting, 'productionDeployment').mockImplementation(async () => {
    settle();
    const newest = builds.filter((b) => b.target === 'production').at(-1);
    if (!newest) return null;
    if (newest.state !== 'ready') return { id: newest.id, state: newest.state };
    return { id: served!, state: Date.now() < movingUntil ? 'building' : 'ready' };
  });
  vi.spyOn(hosting, 'deleteDeployment').mockImplementation(async (id) => {
    settle();
    if (!next.deletes) throw new Error('Vercel is down');
    const at = builds.findIndex((b) => b.id === id);
    if (id === served) wrong.push(`deleted ${id}, which visitors get`);
    if (builds[at]?.state === 'building') wrong.push(`deleted ${id}, still building`);
    if (at >= 0) builds.splice(at, 1);
  });
  vi.spyOn(hosting, 'deleteProject').mockImplementation(async (_show, fence) => {
    await fence();
    builds.length = 0;
    served = undefined;
  });
  return {
    builds,
    wrong,
    next,
    served: () => (settle(), builds.find((b) => b.id === served)),
    sites: () => (settle(), builds.filter((b) => b.state === 'ready' && !b.offline)),
    /** Someone picks an older build in Vercel's dashboard. */
    rollBack(pick: (from: Built[]) => Built | undefined) {
      settle();
      const to = pick(builds.filter((b) => b.state === 'ready' && b.id !== served));
      if (!to) return;
      served = to.id;
      movingUntil = Date.now() + 30_000;
    }
  };
}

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
  'whatever happens to a show, visitors keep their build, a pause keeps the site, and it settles where its plan says',
  { timeout: 60_000 + SEEDS * 5_000 },
  async () => {
    for (let seed = 1; seed <= SEEDS; seed++) {
      const id = `show${seed}`;
      const roll = random(seed);
      const pick = <T,>(from: T[]): T | undefined => from[Math.floor(roll() * from.length)];
      const pass = (ms: number) => vi.setSystemTime(Date.now() + ms);
      const host = simulatedHost();
      const did: string[] = [];
      const show = async () => (await store.getShow(id))!;
      const explain = (what: string) => `seed ${seed}: ${what}\nafter ${did.join(', ')}`;
      let subscription = 1;
      let mailed = false;
      vi.spyOn(platform.mailer, 'sendRebuildFailing').mockImplementation(async () => {
        if (mailed) host.wrong.push('a second email in one run of failures');
        mailed = true;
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

      const settled = async () => {
        await publish.refreshBuildingDeployments();
        // A production build that worked ends the run of failures.
        if ((await store.deploymentsOf(id)).find((d) => d.target === 'production' && d.state !== 'building')?.state === 'ready') mailed = false;
      };
      const hourly = async () => {
        const request = new Request('http://localhost/api/cron/feeds', { headers: { authorization: 'Bearer cron-secret' } });
        await settled();
        expect((await cron.GET({ request } as unknown as APIContext)).status).toBe(200);
      };
      const bill = async (type: 'subscribed' | 'payment_failed' | 'paused' | 'ended') => {
        const subscriptionId = `sub_${subscription}`;
        await billing.handleBillingEvent({ showId: id, ownerId: 'u1', subscriptionId, changes: [{ type, subscriptionId }] });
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
        poll: settled,
        publish: async () => publish.deploy(await show(), settings).catch(() => {}),
        episode: async () => void (episodes += 1),
        edit: async () => void (title = `Edited ${did.length}`),
        pause: () => bill('paused'),
        resume: () => bill('subscribed'),
        'late payment': () => bill('payment_failed'),
        end: () => bill('ended'),
        'buy again': async () => {
          if ((await show()).plan.state === 'canceled') subscription += 1;
          await bill('subscribed');
        },
        'roll back': async () => host.rollBack(pick)
      };
      const likely = ['hour', 'hour', 'hour', 'poll', 'poll', 'publish', 'publish', 'episode', 'edit', 'pause', 'resume', 'late payment', 'end', 'buy again', 'roll back'];

      await publish.deploy(await show(), settings);
      for (let step = 0; step < STEPS; step++) {
        pass(MINUTE + Math.floor(roll() * 12 * MINUTE));
        Object.assign(host.next, { works: roll() < 0.6, takes: pick([MINUTE / 2, MINUTE, 5 * MINUTE])!, deletes: roll() < 0.9 });
        const action = pick(likely)!;
        did.push(action);
        const sitesBefore = host.sites().length;
        await actions[action]();
        const { plan } = await show();
        if (host.builds.some((b) => b.state === 'ready' && b.target === 'production') && !host.served()) host.wrong.push('visitors get nothing');
        if (plan.state === 'paused' && sitesBefore > 0 && host.sites().length === 0) host.wrong.push('a paused show lost its site');
        expect(host.wrong, explain('went wrong')).toEqual([]);
      }

      // Left alone, with builds that work, the site is where its plan says, and little is kept.
      // A day and a bit: a rebuild that kept failing waits up to 24 hours.
      Object.assign(host.next, { works: true, takes: MINUTE, deletes: true });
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
        // One newer than the page stays: someone went back to the page by hand.
        const older = host.sites().filter((b) => b.createdAt < host.served()!.createdAt);
        if (last.plan.state === 'canceled') expect(older, explain('an ended plan’s site is deleted')).toEqual([]);
      }
      expect(host.builds.filter((b) => b.state === 'ready').length, explain('few builds stay')).toBeLessThanOrEqual(3);
      expect(host.builds.filter((b) => b.state === 'failed').length, explain('few failed builds stay')).toBeLessThanOrEqual(1);

      const ended = last.plan.state === 'canceled';
      expect(await deletion.deleteForOwner(last), explain('only an ended plan lets the show go')).toBe(ended);
      expect(host.builds.length === 0, explain('its builds go with it')).toBe(ended || records.length === 0);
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
