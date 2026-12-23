import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import type { Vercel } from '@vercel/sdk';
import type { APIContext } from 'astro';
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

import { hue, type Deployment, type Show } from '../src/server/model';
import type { HostBuild } from '../src/server/platform/types';
import { vercelHosting } from '../src/server/platform/vercel-hosting';

const migrations = resolve('drizzle');
let store: typeof import('../src/server/db/store');
let publish: typeof import('../src/server/publish');
let limits: typeof import('../src/server/limits');
let cleanup: typeof import('../src/server/cleanup');
let hosting: typeof import('../src/server/platform').platform.hosting;

beforeAll(async () => {
  for (const key of ['VERCEL_TOKEN', 'POLAR_ACCESS_TOKEN', 'RESEND_API_KEY', 'BLOB_READ_WRITE_TOKEN']) delete process.env[key];
  process.chdir(mkdtempSync(join(tmpdir(), 'starpod-cleanup-')));
  process.env.TURSO_DATABASE_URL = 'file:test.db';
  process.env.CRON_SECRET = 'cron-secret';
  const xml = '<rss><channel><title>Fixture</title><item><guid>ep-1</guid><title>One</title></item></channel></rss>';
  vi.stubGlobal('fetch', async () => new Response(xml));
  const { db } = await import('../src/server/db');
  await (await import('drizzle-orm/libsql/migrator')).migrate(db, { migrationsFolder: migrations });
  const { user } = await import('../src/server/db/schema');
  await db.insert(user).values([{ id: 'u1', name: 'Ada', email: 'ada@example.com' }]);
  store = await import('../src/server/db/store');
  publish = await import('../src/server/publish');
  limits = await import('../src/server/limits');
  cleanup = await import('../src/server/cleanup');
  ({ hosting } = (await import('../src/server/platform')).platform);
});

const NOW = Date.parse('2026-12-22T12:00:00.000Z');
const MINUTE = 60_000;

/** A build that started `started` minutes ago and, once ready, was so a minute later unless said. */
const build = (
  id: string,
  started: number,
  { target = 'production', state = 'ready', readyAgo = started - 1, ref }: { target?: HostBuild['target']; state?: HostBuild['state']; readyAgo?: number; ref?: string } = {}
): HostBuild => ({
  id,
  target,
  state,
  createdAt: NOW - started * MINUTE,
  ...(state === 'ready' ? { readyAt: NOW - readyAgo * MINUTE } : {}),
  ref
});
/** Studio's record of a build. */
const record = (id: string, target: 'preview' | 'production' = 'production', state: Deployment['state'] = 'ready', offline = false): Deployment => {
  const base = { id, target, ...(offline ? { offline: true as const } : {}) };
  if (state === 'ready') return { ...base, state, url: `https://${id}.example` };
  if (state === 'error') return { ...base, state, message: 'Build failed' };
  return { ...base, state, startedAt: new Date(NOW).toISOString() };
};
const target = (id: string, state: HostBuild['state'] = 'ready') => ({ id, state });
const superseded = (
  builds: HostBuild[],
  serving: { id: string; state: HostBuild['state'] } | null,
  records: Deployment[] = builds.map((b) => record(b.id, b.target, b.state === 'failed' ? 'error' : b.state)),
  ended = false
) => cleanup.supersededBuilds(builds, serving, records, { ended, now: NOW }).map((b) => b.id);

describe('which builds are superseded', () => {
  test('production keeps what it serves and the build before it', () => {
    const builds = [build('p4', 20), build('p3', 40), build('p2', 60), build('p1', 80)];
    expect(superseded(builds, target('p4'))).toEqual(['p1', 'p2']);
    expect(superseded(builds.slice(0, 2), target('p4'))).toEqual([]);
  });

  test('previews keep the newest ready one, whatever is building or failed since', () => {
    const preview = { target: 'preview' as const };
    const builds = [
      build('v5', 0, { ...preview, state: 'building' }),
      build('v4', 5, { ...preview, state: 'failed' }),
      build('v3', 10, preview),
      build('v2', 15, preview),
      build('v1', 20, preview)
    ];
    expect(superseded(builds, null)).toEqual(['v1', 'v2', 'v4']);
    // Ready on the host, but Studio has not heard: its pages still show v2.
    const records = [record('v3', 'preview', 'building'), record('v2', 'preview'), record('v1', 'preview')];
    expect(superseded(builds.slice(2), null, records)).toEqual(['v1']);
  });

  test('a late build that production moved to is kept, and so are the newest and the one before', () => {
    // p2 finished after p3 and p4, and production went back to it.
    const builds = [build('p4', 30), build('p3', 40), build('p2', 50, { readyAgo: 1 }), build('p1', 60), build('p0', 70)];
    expect(superseded(builds, target('p2'))).toEqual(['p0', 'p3']);
  });

  test('a late build is left alone until the host has had time to serve it', () => {
    const late = (readyAgo: number) => [build('p4', 30), build('p3', 40), build('p2', 50, { readyAgo })];
    expect(superseded(late(9), target('p4'))).toEqual([]);
    expect(superseded(late(10), target('p4'))).toEqual(['p2']);
  });

  test('a build newer than what production serves is kept', () => {
    const builds = [build('p4', 0.5, { readyAgo: 0 }), build('p3', 40), build('p2', 60), build('p1', 80)];
    expect(superseded(builds, target('p3'))).toEqual(['p1']);
  });

  test.each(['building', 'failed'] as const)('no ready production build goes while the target is %s', (state) => {
    const builds = [build('p4', 5, { state }), build('p3', 40), build('p2', 60), build('p1', 80)];
    expect(superseded(builds, target('p4', state))).toEqual([]);
  });

  test('nor while the host reports no target, or one it does not list', () => {
    const builds = [build('p3', 40), build('p2', 60), build('p1', 80)];
    expect(superseded(builds, null)).toEqual([]);
    expect(superseded(builds, target('elsewhere'))).toEqual([]);
  });

  test('of rebuilds that fail every hour, only the last stays', () => {
    const failed = { state: 'failed' as const };
    const builds = [build('f3', 5, failed), build('f2', 65, failed), build('f1', 125, failed), build('p1', 200)];
    expect(superseded(builds, target('f3', 'failed'))).toEqual(['f1', 'f2']);
    expect(superseded(builds, target('p1'))).toEqual(['f1', 'f2']);
  });

  test('a build Studio still tracks as building stays, by its ID or its reference', () => {
    const builds = [build('p4', 20), build('p3', 40), build('p2', 60), build('p1', 80, { ref: 'pending:1' }), build('p0', 90)];
    const records = [
      record('p4'),
      record('p3'),
      record('p2', 'production', 'building'),
      record('pending:1', 'production', 'building'),
      record('p0')
    ];
    expect(superseded(builds, target('p4'), records)).toEqual(['p0']);
  });

  test('neither an offline page nor a build Studio has no record of is the one to roll back to', () => {
    const builds = [build('p3', 20), build('off', 40), build('p2', 60), build('p1', 80), build('placeholder', 100)];
    const records = [record('p3'), record('off', 'production', 'ready', true), record('p2'), record('p1')];
    expect(superseded(builds, target('p3'), records)).toEqual(['placeholder', 'p1', 'off']);
  });

  test('an ended plan’s site keeps no build once production serves the offline page', () => {
    const builds = [build('off', 20), build('p2', 60), build('p1', 80), build('v1', 90, { target: 'preview' })];
    const records = [record('off', 'production', 'ready', true), record('p2'), record('p1'), record('v1', 'preview')];
    expect(superseded(builds, target('off'), records, true)).toEqual(['p1', 'p2']);
    // Not before: production still serves the site.
    expect(superseded(builds.slice(1), target('p2'), records.slice(1), true)).toEqual([]);
    // Paused, or subscribed again with its rebuild on the way: there is a site to roll back to.
    expect(superseded(builds, target('off'), records, false)).toEqual(['p1']);
  });

  test('in no arrangement does what production serves go, or more than three ready builds stay', () => {
    const ids = ['a', 'b', 'c', 'd', 'e'];
    const states = ['ready', 'failed', 'building'] as const;
    const broken: unknown[] = [];
    // Every state of each of five production builds, every one of them the target, any of them just ready.
    for (let n = 0; n < states.length ** ids.length; n++) {
      const builds = ids.map((id, i) =>
        build(id, 100 - i * 10, { state: states[Math.floor(n / states.length ** i) % states.length], readyAgo: (n + i) % 2 ? 1 : 30 })
      );
      for (const serving of builds) {
        for (const ended of [true, false]) {
          for (const offline of ids) {
            const records = builds.map((b) => record(b.id, 'production', b.state === 'failed' ? 'error' : b.state, b.id === offline)).reverse();
            const gone = superseded(builds, serving, records, ended);
            const left = builds.filter((b) => !gone.includes(b.id));
            const ready = left.filter((b) => b.state === 'ready');
            const settled = ready.filter((b) => b.readyAt! <= NOW - cleanup.SETTLED_MS);
            const right =
              left.includes(serving) &&
              builds.every((b) => b.state !== 'building' || left.includes(b)) &&
              (serving.state === 'ready'
                ? settled.length <= 3
                : ready.length === builds.filter((b) => b.state === 'ready').length) &&
              // The next pass finds nothing more to do.
              superseded(left, serving, records, ended).length === 0;
            if (!right) broken.push({ builds, serving, ended, offline, gone });
          }
        }
      }
    }
    expect(broken).toEqual([]);
  });
});

describe('on the fake host', () => {
  const settings = {
    blurb: 'b',
    description: 'd',
    people: [{ id: 'ada', name: 'Ada', bio: '', photo: 'ada.jpg', hosting: {}, exceptions: {} }],
    sponsors: [],
    platforms: {},
    rssFeed: 'https://example.com/feed.xml',
    theme: { accent: hue(292), mode: 'system' as const },
    analytics: true
  };
  const active = { state: 'active' as const, subscriptionId: 'sub_1' };
  const canceled = { state: 'canceled' as const, subscriptionId: 'sub_1' };
  const showFor = (id: string, plan: Show['plan'] = active): Show => ({
    id,
    ownerId: 'u1',
    slug: id,
    feed: { url: settings.rssFeed, title: 'Fixture', description: '', people: [], fingerprint: 'g:1' },
    draft: settings,
    published: null,
    publication: null,
    projectId: null,
    claimToken: null,
    plan
  });

  let logged: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
    logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  const pass = (ms: number) => vi.setSystemTime(Date.now() + ms);
  const onHost = async (id: string) => {
    const { projectId } = (await store.getShow(id))!;
    return (await hosting.listDeployments(projectId!)).map((b) => b.id).sort();
  };
  const recorded = async (id: string) => (await store.deploymentsOf(id)).map((d) => d.id).sort();

  /** Publishes, and settles it `after` ms on, as a polling tab does. */
  async function publishes(id: string, blurb: string, after = 5000) {
    const { id: deployment } = await publish.deploy((await store.getShow(id))!, { ...settings, blurb });
    pass(after);
    expect(await publish.refreshDeployment(deployment)).toMatchObject({ state: 'ready' });
    return deployment;
  }
  async function previews(id: string) {
    const show = (await store.getShow(id))!;
    const started = await limits.startPreview({ id: 'u1', email: 'ada@example.com' }, show, Date.now());
    if (!started.ok) throw new Error(started.message);
    const { id: deployment } = await publish.deployPreview(show, settings, started.reserved);
    pass(5000);
    await publish.refreshDeployment(deployment);
    return deployment;
  }
  const hourly = async () => {
    const { GET } = await import('../src/pages/api/cron/feeds');
    const request = new Request('http://localhost/api/cron/feeds', { headers: { authorization: 'Bearer cron-secret' } });
    expect((await GET({ request } as unknown as APIContext)).status).toBe(200);
  };

  test('a show settles at three builds, however many it makes', async () => {
    await store.saveShow(showFor('busy'));
    const kept: string[] = [];
    for (let i = 0; i < 5; i++) {
      kept.push(await previews('busy'), await publishes('busy', `v${i}`));
      pass(cleanup.SETTLED_MS);
    }
    const expected = [kept.at(-1)!, kept.at(-2)!, kept.at(-3)!].sort();
    expect(await onHost('busy')).toEqual(expected);
    expect(await recorded('busy')).toEqual(expected);
    expect((await hosting.productionDeployment((await store.getShow('busy'))!.projectId!))?.id).toBe(kept.at(-1));
  });

  test('a failed deletion is logged, leaves the publish alone, and is tried again within the hour', async () => {
    await store.saveShow(showFor('failing'));
    const first = await publishes('failing', 'one');
    pass(cleanup.SETTLED_MS);
    const second = await publishes('failing', 'two');
    pass(cleanup.SETTLED_MS);
    vi.spyOn(hosting, 'deleteDeployment').mockRejectedValueOnce(new Error('Vercel is down'));
    const third = await publishes('failing', 'three');
    expect((await store.getShow('failing'))!.published?.blurb).toBe('three');
    expect(logged).toHaveBeenCalledWith(expect.stringContaining(first), expect.any(Error));
    expect(await onHost('failing')).toEqual([first, second, third].sort());
    expect(await recorded('failing')).toContain(first);

    await hourly();
    expect(await onHost('failing')).toEqual([second, third].sort());
    expect(await recorded('failing')).toEqual([second, third].sort());
  });

  test('a host that cannot list its builds does not fail the publish either', async () => {
    await store.saveShow(showFor('unlisted'));
    vi.spyOn(hosting, 'listDeployments').mockRejectedValue(new Error('Vercel is down'));
    await publishes('unlisted', 'one');
    expect((await store.getShow('unlisted'))!.published?.blurb).toBe('one');
    expect(logged).toHaveBeenCalled();
  });

  test('a list that leaves out what production serves changes nothing', async () => {
    await store.saveShow(showFor('partial'));
    const made = [await previews('partial'), await publishes('partial', 'one')].sort();
    vi.spyOn(hosting, 'listDeployments').mockResolvedValueOnce([]);
    await cleanup.deleteOldBuilds('partial');
    expect(await onHost('partial')).toEqual(made);
    expect(await recorded('partial')).toEqual(made);
  });

  test('production moved by hand while a pass runs stops it from deleting any production build', async () => {
    await store.saveShow(showFor('rolled'));
    const unlisted = vi.spyOn(hosting, 'listDeployments').mockRejectedValue(new Error('not yet'));
    const builds: string[] = [];
    for (const blurb of ['one', 'two', 'three']) {
      builds.push(await publishes('rolled', blurb));
      pass(cleanup.SETTLED_MS);
    }
    unlisted.mockRestore();
    // Someone rolls back to the first build in Vercel's dashboard, right after the pass asked.
    vi.spyOn(hosting, 'productionDeployment')
      .mockResolvedValueOnce({ id: builds[2], state: 'ready' })
      .mockResolvedValue({ id: builds[0], state: 'ready' });
    await cleanup.deleteOldBuilds('rolled');
    expect(await onHost('rolled')).toEqual([...builds].sort());
    // The next pass goes by what production serves now.
    await cleanup.deleteOldBuilds('rolled');
    expect(await onHost('rolled')).toEqual([builds[0], builds[2]].sort());
  });

  test.each([
    ['is under way', []],
    ['starts right after the pass asked', ['succeeded']]
  ])('a rollback in Vercel’s dashboard that %s keeps its destination', async (_when, before) => {
    const id = `rollback-${before.length}`;
    await store.saveShow(showFor(id));
    const unlisted = vi.spyOn(hosting, 'listDeployments').mockRejectedValue(new Error('not yet'));
    const builds: string[] = [];
    for (const blurb of ['one', 'two', 'three']) {
      builds.push(await publishes(id, blurb));
      pass(cleanup.SETTLED_MS);
    }
    unlisted.mockRestore();
    // Vercel names the old target until its job has moved the domains to the first build.
    const jobs = [...before];
    const getProject = async ({ rollbackInfo }: { rollbackInfo?: boolean }) => ({
      targets: { production: { id: builds[2], readyState: 'READY' } },
      lastAliasRequest: rollbackInfo
        ? { type: 'rollback', toDeploymentId: builds[0], jobStatus: jobs.shift() ?? 'in-progress', requestedAt: Date.now() }
        : null
    });
    const asVercelSays = vercelHosting({ projects: { getProject } } as unknown as Vercel, 'team_1', 'sites.example');
    vi.spyOn(hosting, 'productionDeployment').mockImplementation(asVercelSays.productionDeployment);
    await cleanup.deleteOldBuilds(id);
    expect(await onHost(id)).toEqual([...builds].sort());
  });

  test('an ended plan’s site is deleted once production serves the offline page, and a renewal rebuilds it', async () => {
    await store.saveShow(showFor('ended'));
    const preview = await previews('ended');
    await publishes('ended', 'one');
    pass(cleanup.SETTLED_MS);
    const site = await publishes('ended', 'two');
    pass(cleanup.SETTLED_MS);
    await store.updateShow('ended', { plan: canceled });
    await publish.syncWithPlan('ended');
    // Still building: production serves the site until the page is ready.
    expect(await onHost('ended')).toContain(site);

    pass(60 * MINUTE);
    await hourly();
    const offline = (await store.deploymentsOf('ended')).find((d) => d.offline)!;
    expect(await onHost('ended')).toEqual([offline.id, preview].sort());
    expect(await recorded('ended')).toEqual([offline.id, preview].sort());
    // Settled: the next pass neither sends the page again nor deletes it.
    pass(60 * MINUTE);
    await hourly();
    expect(await onHost('ended')).toEqual([offline.id, preview].sort());

    await store.updateShow('ended', { plan: { state: 'active', subscriptionId: 'sub_2' } });
    await publish.syncWithPlan('ended');
    const rebuilt = (await store.deploymentsOf('ended')).find((d) => d.state === 'building')!;
    pass(5000);
    await publish.refreshDeployment(rebuilt.id);
    expect((await store.getShow('ended'))!.published?.blurb).toBe('two');
    expect((await hosting.productionDeployment((await store.getShow('ended'))!.projectId!))?.id).toBe(rebuilt.id);
  });

  test('a paused show keeps the build to go back to, until its subscription ends', async () => {
    await store.saveShow(showFor('paused'));
    const first = await publishes('paused', 'one');
    pass(cleanup.SETTLED_MS);
    const site = await publishes('paused', 'two');
    pass(cleanup.SETTLED_MS);
    await store.updateShow('paused', { plan: { state: 'paused', subscriptionId: 'sub_1' } });
    await publish.syncWithPlan('paused');
    for (let i = 0; i < 3; i++) {
      pass(60 * MINUTE);
      await hourly();
    }
    const offline = (await store.deploymentsOf('paused')).find((d) => d.offline)!.id;
    expect((await hosting.productionDeployment((await store.getShow('paused'))!.projectId!))?.id).toBe(offline);
    expect(await onHost('paused')).toEqual([offline, site].sort());
    expect(await onHost('paused')).not.toContain(first);

    // Resumed: the site is rebuilt as it was, and the build from before the pause is still the one to roll back to.
    await store.updateShow('paused', { plan: active });
    await publish.syncWithPlan('paused');
    const rebuilt = (await store.deploymentsOf('paused')).find((d) => d.state === 'building')!.id;
    pass(60 * MINUTE);
    await hourly();
    expect((await store.getShow('paused'))!.published?.blurb).toBe('two');
    expect(await onHost('paused')).toEqual([rebuilt, site].sort());

    // Paused again, then ended without coming back: now the site goes.
    await store.updateShow('paused', { plan: { state: 'paused', subscriptionId: 'sub_1' } });
    await publish.syncWithPlan('paused');
    pass(60 * MINUTE);
    await hourly();
    expect(await onHost('paused')).toContain(rebuilt);
    await store.updateShow('paused', { plan: canceled });
    await publish.syncWithPlan('paused');
    pass(60 * MINUTE);
    await hourly();
    expect(await recorded('paused')).toEqual([(await store.deploymentsOf('paused')).find((d) => d.offline)!.id]);
    expect(await onHost('paused')).toEqual(await recorded('paused'));
  });

  test('a failed Publish does not make a rebuild that keeps failing start its waits over', async () => {
    const { platform } = await import('../src/server/platform');
    const mail = vi.spyOn(platform.mailer, 'sendRebuildFailing');
    await store.saveShow(showFor('streak'));
    const site = await publishes('streak', 'one');
    // An episode has come out since.
    const { feed } = (await store.getShow('streak'))!;
    await store.updateShow('streak', { feed: { ...feed, fingerprint: 'before' } });
    // From here on every build of the show fails, on the host and in what it reports.
    const failed = new Set<string>();
    const asBuilt = { deploymentStatus: hosting.deploymentStatus, listDeployments: hosting.listDeployments };
    vi.spyOn(hosting, 'deploymentStatus').mockImplementation(async (id) =>
      failed.has(id) ? { state: 'error', message: 'exit code 1' } : asBuilt.deploymentStatus(id)
    );
    vi.spyOn(hosting, 'listDeployments').mockImplementation(async (projectId) =>
      (await asBuilt.listDeployments(projectId)).map((b) => (failed.has(b.id) ? { ...b, state: 'failed' as const } : b))
    );
    const { projectId } = (await store.getShow('streak'))!;
    vi.spyOn(hosting, 'productionDeployment').mockImplementation(async (id) =>
      id === projectId ? { id: site, state: 'ready' } : null
    );
    /** An hourly pass. Says whether it sent a build, which fails. */
    const passes = async () => {
      pass(60 * MINUTE);
      await cleanup.deleteOldBuilds('streak');
      const sent = await publish.redeployIfStale('streak', feed.fingerprint);
      if (sent) {
        failed.add(sent.id);
        pass(MINUTE);
        await publish.refreshDeployment(sent.id);
      }
      return sent !== null;
    };
    expect([await passes(), await passes(), await passes()]).toEqual([true, true, false]);
    expect(mail).toHaveBeenCalledTimes(1);

    // The owner tries a Publish, and it fails too. Its build is newer, so the rebuild's goes.
    const theirs = await publish.deploy((await store.getShow('streak'))!, { ...settings, blurb: 'two' });
    failed.add(theirs.id);
    pass(MINUTE);
    await publish.refreshDeployment(theirs.id);
    const later: boolean[] = [];
    for (let i = 0; i < 6; i++) later.push(await passes());
    expect(await onHost('streak')).toHaveLength(2);
    // Two hours after the second failure, then four after the third. No second email.
    expect(later.filter(Boolean)).toHaveLength(2);
    expect(mail).toHaveBeenCalledTimes(1);
  });

  test('deleted previews still count towards the limits for a day, then their records go', async () => {
    await store.saveShow(showFor('counted', { state: 'trial' }));
    for (let i = 0; i < limits.TRIAL_PREVIEWS_PER_ACCOUNT_PER_HOUR; i++) await previews('counted');
    expect(await onHost('counted')).toHaveLength(1);
    const verdict = await limits.canPreview({ id: 'u1', email: 'ada@example.com' }, (await store.getShow('counted'))!, Date.now());
    expect(verdict).toMatchObject({ ok: false, message: expect.stringContaining('in the last hour') });

    const [newest] = await onHost('counted');
    pass(25 * 60 * MINUTE);
    await hourly();
    expect(await recorded('counted')).toEqual([newest]);
  });

  test('a backlog goes a few at a time, oldest first, whoever runs the passes at once', async () => {
    await store.saveShow(showFor('backlog'));
    const listed = vi.spyOn(hosting, 'listDeployments').mockRejectedValue(new Error('not yet'));
    const made: string[] = [];
    for (let i = 0; i < cleanup.DELETES_PER_PASS + 5; i++) made.push(await publishes('backlog', `v${i}`));
    listed.mockRestore();
    pass(cleanup.SETTLED_MS);
    await Promise.all([cleanup.deleteOldBuilds('backlog'), cleanup.deleteOldBuilds('backlog')]);
    expect(await onHost('backlog')).toEqual(made.slice(cleanup.DELETES_PER_PASS).sort());
    await hourly();
    expect(await onHost('backlog')).toEqual(made.slice(-2).sort());
  });

  test('the hourly pass stays under Vercel’s limit on deletions, however many shows have a backlog', async () => {
    const shows = Array.from({ length: 11 }, (_, i) => `many${i}`);
    for (const id of shows) await store.saveShow({ ...showFor(id), projectId: `prj_${id}` });
    // Each has 13 builds and serves the last. One show's last settles within the pass.
    const last = (projectId: string) => `${projectId}-12`;
    await store.saveDeployment('many0', { state: 'building', id: last('prj_many0'), target: 'production', startedAt: new Date().toISOString() });
    vi.spyOn(hosting, 'deploymentStatus').mockResolvedValue({ state: 'ready', url: 'https://many0.example' });
    vi.spyOn(hosting, 'productionDeployment').mockImplementation(async (projectId) =>
      projectId.startsWith('prj_many') ? { id: last(projectId), state: 'ready' } : null
    );
    const deleted: string[] = [];
    vi.spyOn(hosting, 'deleteDeployment').mockImplementation(async (id) => void deleted.push(id));
    vi.spyOn(hosting, 'listDeployments').mockImplementation(async (projectId) =>
      projectId.startsWith('prj_many')
        ? Array.from({ length: 13 }, (_, i) => build(`${projectId}-${i}`, 500 - i)).filter((b) => !deleted.includes(b.id))
        : []
    );
    await hourly();
    // Vercel allows a team 200 in ten minutes, and publishes delete some too.
    expect(deleted).toHaveLength(100);
    await hourly();
    await hourly();
    expect(deleted).toHaveLength(shows.length * 12);
  });

  test('a pass that stopped after deleting a build is finished by the next', async () => {
    await store.saveShow(showFor('crashed'));
    const first = await publishes('crashed', 'one');
    pass(cleanup.SETTLED_MS);
    const second = await publishes('crashed', 'two');
    // Deleted on the host, its record left behind.
    await hosting.deleteDeployment(first);
    expect(await recorded('crashed')).toContain(first);
    await hourly();
    expect(await recorded('crashed')).toEqual([second]);
  });

  test('a lost Publish keeps its record while the host may have built it', async () => {
    await store.saveShow(showFor('lost'));
    vi.spyOn(hosting, 'deploy').mockRejectedValueOnce(new Error('answer lost'));
    await expect(publish.deploy((await store.getShow('lost'))!, settings)).rejects.toThrow('answer lost');
    const [pending] = await recorded('lost');
    pass(25 * 60 * MINUTE);
    await hourly();
    expect(await store.getDeployment(pending)).toMatchObject({ state: 'error' });
    expect(publish.mayServe((await store.getShow('lost'))!, await store.deploymentsOf('lost'))).toBe(true);
  });
});
