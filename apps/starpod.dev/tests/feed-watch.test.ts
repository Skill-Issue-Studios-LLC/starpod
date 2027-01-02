import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import type { APIContext } from 'astro';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';

import { hue, type Plan, type Show } from '../src/server/model';

// The hourly pass on real rows and the fake host: which feeds it reads, and
// which changes to them build the site again.
const migrations = resolve('drizzle');
let store: typeof import('../src/server/db/store');
let cron: typeof import('../src/pages/api/cron/feeds');
let feeds: typeof import('../src/server/feed');
let hosting: typeof import('../src/server/platform').platform.hosting;

type Request304 = { etag: string | null; since: string | null };
type Feed = {
  title: string;
  episodes: number;
  etag?: string;
  lastModified?: string;
  alwaysSame?: boolean;
  redirectsTo?: string;
  whileRead?: () => Promise<unknown>;
};
/** Each show's feed as its host has it now, by address. */
const hosted = new Map<string, Feed>();
const reads: Array<{ url: string; status: number } & Request304> = [];
let open = 0;
let mostOpen = 0;

const xmlOf = ({ title, episodes }: Feed) =>
  `<rss><channel><title>Fixture</title>${Array.from({ length: episodes }, (_, i) => `<item><guid>ep-${episodes - i}</guid><title>${title}</title><enclosure url="https://cdn.example/${episodes - i}.mp3" type="audio/mpeg"/></item>`).join('')}</channel></rss>`;

beforeAll(async () => {
  for (const key of ['VERCEL_TOKEN', 'POLAR_ACCESS_TOKEN', 'RESEND_API_KEY', 'BLOB_READ_WRITE_TOKEN']) delete process.env[key];
  process.chdir(mkdtempSync(join(tmpdir(), 'starpod-feed-watch-')));
  process.env.TURSO_DATABASE_URL = ':memory:';
  process.env.CRON_SECRET = 'cron-secret';
  vi.stubGlobal('fetch', async (input: string | URL, init?: RequestInit) => {
    const url = String(input);
    const feed = hosted.get(url);
    if (!feed) throw new Error(`Unexpected request to ${url}`);
    mostOpen = Math.max(mostOpen, ++open);
    await new Promise((done) => setTimeout(done, 5));
    await feed.whileRead?.();
    open--;
    const headers = new Headers(init?.headers);
    const asked = { etag: headers.get('if-none-match'), since: headers.get('if-modified-since') };
    const same =
      (asked.etag !== null && (feed.alwaysSame || asked.etag === feed.etag)) ||
      (asked.since !== null && asked.since === feed.lastModified);
    if (feed.redirectsTo) return new Response(null, { status: 302, headers: { location: feed.redirectsTo } });
    reads.push({ url, status: same ? 304 : 200, ...asked });
    return same
      ? new Response(null, { status: 304 })
      : new Response(xmlOf(feed), {
          headers: { ...(feed.etag && { etag: feed.etag }), ...(feed.lastModified && { 'last-modified': feed.lastModified }) }
        });
  });
  const { db } = await import('../src/server/db');
  await (await import('drizzle-orm/libsql/migrator')).migrate(db, { migrationsFolder: migrations });
  const { user } = await import('../src/server/db/schema');
  await db.insert(user).values({ id: 'u1', name: 'Ada', email: 'ada@example.com' });
  store = await import('../src/server/db/store');
  cron = await import('../src/pages/api/cron/feeds');
  feeds = await import('../src/server/feed');
  ({ hosting } = (await import('../src/server/platform')).platform);
});

const HOUR = 60 * 60_000;
beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse('2027-01-01T00:00:00Z'), toFake: ['Date'] });
  for (const method of ['error', 'warn', 'log'] as const) vi.spyOn(console, method).mockImplementation(() => {});
});
afterEach(async () => {
  const { db } = await import('../src/server/db');
  const t = await import('../src/server/db/schema');
  await db.delete(t.deployment);
  await db.delete(t.show);
  hosted.clear();
  reads.length = 0;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

/** A published show whose site was built from its feed as it is now. */
async function published(id: string, feed: Partial<Feed> = {}) {
  const url = `https://feeds.example/${id}.xml`;
  hosted.set(url, { title: 'One', episodes: 1, ...feed });
  const settings: Show['draft'] = {
    blurb: 'b',
    description: 'd',
    people: [{ id: 'ada', name: 'Ada', bio: '', photo: null, hosting: {}, exceptions: {} }],
    sponsors: [],
    platforms: {},
    rssFeed: url,
    theme: { accent: hue(292), mode: 'system' },
    analytics: true
  };
  await store.saveShow({
    id,
    ownerId: 'u1',
    slug: id,
    feed: await feeds.fetchFeed(url),
    draft: settings,
    published: null,
    publication: null,
    projectId: null,
    claimToken: null,
    plan: { state: 'active', subscriptionId: 'sub_1' }
  });
  const { deploy, refreshDeployment } = await import('../src/server/publish');
  const { id: build } = await deploy((await store.getShow(id))!, settings);
  vi.setSystemTime(Date.now() + 60_000);
  expect(await refreshDeployment(build)).toMatchObject({ state: 'ready' });
  reads.length = 0;
  return {
    host: hosted.get(url)!,
    show: async () => (await store.getShow(id))!,
    plan: (plan: Plan) => store.changePlan(id, () => plan)
  };
}

/** One hourly pass: the shows it sent a build for. */
async function hourly(): Promise<string[]> {
  vi.setSystemTime(Date.now() + HOUR);
  const request = new Request('http://localhost/api/cron/feeds', { headers: { authorization: 'Bearer cron-secret' } });
  const response = await cron.GET({ request } as unknown as APIContext);
  const { shows } = (await response.json()) as { shows: Array<{ slug: string; rebuilt?: boolean }> };
  return shows.filter((show) => show.rebuilt).map((show) => show.slug);
}

test('a new episode is built on the next pass, an edit once two passes in a row read it, each of them once', async () => {
  const { host } = await published('edited');
  expect([await hourly(), await hourly()]).toEqual([[], []]);
  host.title = 'Won';
  expect([await hourly(), await hourly(), await hourly(), await hourly()]).toEqual([[], ['edited'], [], []]);
  host.episodes = 2;
  expect([await hourly(), await hourly(), await hourly()]).toEqual([['edited'], [], []]);
});

test('a feed that reads differently every time is built for new episodes alone', async () => {
  const { host } = await published('churning');
  const built: string[] = [];
  for (let hour = 0; hour < 24; hour++) {
    host.title = `Read ${hour}`;
    built.push(...(await hourly()));
  }
  expect(built).toEqual([]);
  host.episodes = 2;
  host.title = 'Another';
  expect(await hourly()).toEqual(['churning']);
});

test('builds that keep failing wait longer and tell the owner once, though the feed reads differently every time', async () => {
  const { host } = await published('failing');
  const { platform } = await import('../src/server/platform');
  const told = vi.spyOn(platform.mailer, 'sendRebuildFailing').mockResolvedValue();
  const status = vi.spyOn(hosting, 'deploymentStatus').mockResolvedValue({ state: 'error', message: 'exit code 1' });
  host.episodes = 2;
  const built: number[] = [];
  for (let hour = 0; hour < 24; hour++) {
    host.title = `Read ${hour}`;
    if ((await hourly()).length > 0) built.push(hour);
  }
  expect(built).toEqual([0, 1, 3, 7, 15]);
  expect(told).toHaveBeenCalledOnce();
  // An edit that stays may be what fixes it: built at once, and its waits start over.
  host.title = 'Won';
  expect([await hourly(), await hourly(), await hourly(), await hourly()]).toEqual([[], ['failing'], ['failing'], []]);
  status.mockRestore();
});

test('the owner of a show whose edit can’t be built hears of it, though the feed has changed again since', async () => {
  const { host } = await published('drafting');
  const { platform } = await import('../src/server/platform');
  const told = vi.spyOn(platform.mailer, 'sendRebuildFailing').mockResolvedValue();
  const status = vi.spyOn(hosting, 'deploymentStatus').mockResolvedValue({ state: 'error', message: 'exit code 1' });
  // Visitors keep the last build that worked, and the host says so.
  const production = vi.spyOn(hosting, 'productionDeployment').mockImplementation(async () => {
    const ready = (await store.deploymentsOf('drafting')).find((d) => d.state === 'ready');
    return ready ? { id: ready.id, state: 'ready' } : null;
  });
  host.title = 'Two';
  expect([await hourly(), await hourly(), await hourly()]).toEqual([[], ['drafting'], ['drafting']]);
  // Back to what the site shows: nothing is out of date.
  host.title = 'One';
  await hourly();
  expect(told).not.toHaveBeenCalled();
  for (const title of ['Three', 'Four', 'Five']) {
    host.title = title;
    expect(await hourly()).toEqual([]);
  }
  expect(told).toHaveBeenCalledOnce();
  status.mockRestore();
  production.mockRestore();
});

test('the edit that is built is the one two passes read, though its host answers differently right after', async () => {
  const { host, show } = await published('two-minds');
  host.title = 'Two';
  await hourly();
  const read = (await show()).feed.read!.fingerprint;
  host.whileRead = async () => {
    host.whileRead = async () => void (host.title = 'Three');
  };
  expect(await hourly()).toEqual(['two-minds']);
  const [build] = await store.deploymentsOf('two-minds');
  expect(build).toMatchObject({ state: 'building', publishes: { fingerprint: read } });
  expect(reads).toHaveLength(2);
});

test('a show published from another feed while its last one is read is built from the new one', async () => {
  const { host, show } = await published('switching');
  const elsewhere = 'https://feeds.example/switched.xml';
  hosted.set(elsewhere, { title: 'Elsewhere', episodes: 3 });
  const fingerprint = (await feeds.fetchFeed(elsewhere)).fingerprint;
  host.title = 'Won';
  host.whileRead = async () => {
    const { deploy, refreshDeployment } = await import('../src/server/publish');
    const { id } = await deploy(await show(), { ...(await show()).draft, rssFeed: elsewhere });
    vi.setSystemTime(Date.now() + 60_000);
    await refreshDeployment(id);
  };
  expect(await hourly()).toEqual([]);
  const builds = await store.deploymentsOf('switching');
  expect(builds[0]).toMatchObject({ publishes: { settings: { rssFeed: elsewhere }, fingerprint } });
  expect((await show()).feed.read).toBeUndefined();
});

test('a read from before a Publish doesn’t replace what was published', async () => {
  const { host, show } = await published('overtaken');
  host.title = 'Two';
  await hourly();
  const { fetchFeed } = feeds;
  const older = { ...host };
  host.whileRead = async () => {
    // The pass has asked; the owner publishes a later edit before it hears back.
    delete host.whileRead;
    host.title = 'Three';
    const { deploy, refreshDeployment } = await import('../src/server/publish');
    vi.setSystemTime(Date.now() + 6 * 60_000);
    const { id } = await deploy(await show(), (await show()).draft);
    vi.setSystemTime(Date.now() + 60_000);
    await refreshDeployment(id);
    host.title = older.title;
  };
  expect(await hourly()).toEqual([]);
  host.title = 'Three';
  const [latest] = await store.deploymentsOf('overtaken');
  expect(latest).toMatchObject({ state: 'ready', publishes: { fingerprint: (await fetchFeed('https://feeds.example/overtaken.xml')).fingerprint } });
  expect([await hourly(), await hourly()]).toEqual([[], []]);
});

test('what was read of the last feed doesn’t count for the one a show is published from now', async () => {
  const { host, show } = await published('moved');
  const elsewhere = 'https://feeds.example/moved-to.xml';
  const next: Feed = { title: 'One', episodes: 1 };
  hosted.set(elsewhere, next);
  host.title = 'Won';
  expect(await hourly()).toEqual([]);
  const { deploy, refreshDeployment } = await import('../src/server/publish');
  const { id } = await deploy(await show(), { ...(await show()).draft, rssFeed: elsewhere });
  vi.setSystemTime(Date.now() + 60_000);
  await refreshDeployment(id);
  next.title = 'Won';
  expect([await hourly(), await hourly()]).toEqual([[], ['moved']]);
});

test('shows published before edits counted aren’t rebuilt for it, and their next edit is noticed', async () => {
  const old = await published('old');
  const behind = await published('behind');
  for (const { show } of [old, behind]) {
    const { id, feed } = await show();
    await store.updateShow(id, { feed: { ...feed, fingerprint: 'ep-1:1' } });
  }
  behind.host.episodes = 2;
  expect(await hourly()).toEqual(['behind']);
  expect((await old.show()).feed.fingerprint).toMatch(/^ep-1:1:[0-9a-f]{64}$/);
  expect(await hourly()).toEqual([]);
  old.host.title = 'Won';
  expect([await hourly(), await hourly(), await hourly()]).toEqual([[], ['old'], []]);
});

test('a failing rebuild from before edits counted keeps its place in the waits', async () => {
  const { show, host } = await published('waiting');
  host.episodes = 2;
  const status = vi.spyOn(hosting, 'deploymentStatus').mockResolvedValue({ state: 'error', message: 'exit code 1' });
  expect([await hourly(), await hourly(), await hourly()]).toEqual([['waiting'], ['waiting'], []]);
  const [failed] = await store.deploymentsOf('waiting');
  if (failed.state !== 'error' || !failed.failed) throw new Error('not a failed rebuild');
  await store.moveDeployment(failed.id, 'error', { ...failed, failed: { ...failed.failed, fingerprint: 'ep-2:2' } });
  const { feed } = await show();
  await store.updateShow('waiting', { feed: { ...feed, fingerprint: 'ep-1:1' } });
  expect([await hourly(), await hourly(), await hourly(), await hourly()]).toEqual([['waiting'], [], [], []]);
  status.mockRestore();
});

test('an unchanged feed sends no body', async () => {
  const { host } = await published('tagged', { etag: '"a"' });
  const dated = await published('dated', { lastModified: 'Tue, 22 Dec 2026 10:00:00 GMT' });
  await hourly();
  expect(reads.map((read) => read.status)).toEqual([200, 200]);
  reads.length = 0;
  await hourly();
  expect(reads).toEqual(
    expect.arrayContaining([
      { url: 'https://feeds.example/tagged.xml', status: 304, etag: '"a"', since: null },
      { url: 'https://feeds.example/dated.xml', status: 304, etag: null, since: dated.host.lastModified }
    ])
  );
  Object.assign(host, { etag: '"b"', title: 'Won' });
  expect([await hourly(), await hourly(), await hourly()]).toEqual([[], ['tagged'], []]);
});

test('a host that always says "unchanged" can’t keep a site building', async () => {
  const { host, show } = await published('stuck', { etag: '"a"' });
  await hourly();
  Object.assign(host, { alwaysSame: true, title: 'Won' });
  // The owner publishes the edit the host won't admit to.
  const { deploy, refreshDeployment } = await import('../src/server/publish');
  const { id } = await deploy(await show(), (await show()).draft);
  vi.setSystemTime(Date.now() + 60_000);
  await refreshDeployment(id);
  expect([await hourly(), await hourly(), await hourly()]).toEqual([[], [], []]);
});

test('another feed is never asked about with the last one’s tag', async () => {
  const { show } = await published('moved', { etag: '"a"' });
  await hourly();
  const elsewhere = 'https://feeds.example/elsewhere.xml';
  hosted.set(elsewhere, { title: 'One', episodes: 1, etag: '"a"' });
  const { published: settings, feed } = await show();
  reads.length = 0;
  await feeds.checkFeed(elsewhere, feed);
  expect(settings?.rssFeed).not.toBe(elsewhere);
  expect(reads).toEqual([{ url: elsewhere, status: 200, etag: null, since: null }]);
});

test('a site that comes back is built though its feed says it hasn’t changed', async () => {
  const { plan } = await published('resting', { etag: '"a"' });
  await hourly();
  await plan({ state: 'paused', subscriptionId: 'sub_1' });
  await hourly();
  await plan({ state: 'active', subscriptionId: 'sub_1' });
  reads.length = 0;
  expect(await hourly()).toEqual(['resting']);
  expect(reads.map((read) => read.status)).toEqual([304, 200]);
});

test('a feed that starts to redirect, or stops, is read in full', async () => {
  const { host } = await published('redirecting', { etag: '"a"', lastModified: 'Tue, 22 Dec 2026 10:00:00 GMT' });
  await hourly();
  // Another file with the same validators, as a host's move can leave.
  const target = { ...host, title: 'Won' };
  hosted.set('https://feeds.example/target.xml', target);
  host.redirectsTo = 'https://feeds.example/target.xml';
  expect([await hourly(), await hourly(), await hourly()]).toEqual([[], ['redirecting'], []]);
  host.title = 'Direct';
  delete host.redirectsTo;
  expect([await hourly(), await hourly()]).toEqual([[], ['redirecting']]);
});

test('no more than four feeds are read at once, and one that fails holds up no other', async () => {
  for (let i = 0; i < 12; i++) await published(`many${i}`);
  hosted.delete('https://feeds.example/many0.xml');
  mostOpen = 0;
  await hourly();
  expect(mostOpen).toBe(4);
  expect(reads).toHaveLength(11);
});

test('sites that are being sent hold up no feed', async () => {
  for (let i = 0; i < 6; i++) (await published(`sending${i}`)).host.episodes = 2;
  const deploy = hosting.deploy.bind(hosting);
  let sending = 0;
  let allSending = () => {};
  const all = new Promise<void>((done) => (allSending = done));
  vi.spyOn(hosting, 'deploy').mockImplementation(async (...args) => {
    if (++sending === 6) allSending();
    await Promise.race([all, new Promise((done) => setTimeout(done, 500))]);
    expect(sending).toBe(6);
    return deploy(...args);
  });
  mostOpen = 0;
  expect(await hourly()).toHaveLength(6);
  expect(mostOpen).toBeLessThanOrEqual(4);
  // Each was built from the one read of its feed.
  expect(reads).toHaveLength(6);
});

test('a site whose plan ended goes offline before any domain is checked', async () => {
  const { plan } = await published('ended');
  await plan({ state: 'canceled', subscriptionId: 'sub_1' });
  const calls: string[] = [];
  const { takeOffline, listDomains } = hosting;
  vi.spyOn(hosting, 'takeOffline').mockImplementation((...args) => (calls.push('offline'), takeOffline(...args)));
  vi.spyOn(hosting, 'listDomains').mockImplementation((...args) => (calls.push('domains'), listDomains(...args)));
  await hourly();
  expect(calls).toEqual(['offline', 'domains']);
});

test('feeds that never answer don’t keep the domains from being checked', async () => {
  const { host, show } = await published('silent');
  const { projectId } = await show();
  await hosting.addDomain(projectId!, 'stray.example');
  let answer: (() => void) | undefined;
  host.whileRead = () => new Promise<void>((done) => (answer = done));
  const pass = hourly();
  await vi.waitFor(() => expect(answer).toBeDefined());
  const domains = await hosting.listDomains(projectId!);
  answer!();
  await pass;
  expect(domains).not.toContain('stray.example');
});

test('a site that was offline comes back though the domains are slow to check', async () => {
  const { plan } = await published('renewed');
  await plan({ state: 'paused', subscriptionId: 'sub_1' });
  await hourly();
  await plan({ state: 'active', subscriptionId: 'sub_1' });
  const listDomains = hosting.listDomains.bind(hosting);
  let answer = () => {};
  const slow = new Promise<void>((done) => (answer = done));
  vi.spyOn(hosting, 'listDomains').mockImplementation(async (...args) => (await slow, listDomains(...args)));
  const pass = hourly();
  try {
    await vi.waitFor(async () => expect((await store.deploymentsOf('renewed'))[0]).toMatchObject({ state: 'building', publishes: {} }));
  } finally {
    answer();
  }
  expect(await pass).toEqual(['renewed']);
});

test('a site that was offline is read in full before the feeds still waiting', async () => {
  const { plan } = await published('first', { etag: '"a"' });
  await hourly();
  await plan({ state: 'paused', subscriptionId: 'sub_1' });
  await hourly();
  for (let i = 0; i < 11; i++) await published(`waiting${i}`);
  await plan({ state: 'active', subscriptionId: 'sub_1' });
  // An hour that starts from it.
  const shows = await store.publishedShows();
  const at = shows.findIndex((show) => show.id === 'first');
  while (Math.floor(Date.now() / HOUR + 1) % shows.length !== at) vi.setSystemTime(Date.now() + HOUR);
  reads.length = 0;
  expect(await hourly()).toEqual(['first']);
  const full = reads.findIndex((read) => read.url.endsWith('/first.xml') && read.status === 200);
  expect(full).toBeGreaterThan(0);
  expect(full).toBeLessThan(11);
});

test('no show is always the last to have its feed read', async () => {
  for (let i = 0; i < 6; i++) await published(`turn${i}`);
  const first = new Set<string>();
  for (let hour = 0; hour < 6; hour++) {
    reads.length = 0;
    await hourly();
    for (const { url } of reads.slice(0, 4)) first.add(url);
  }
  expect(first.size).toBe(6);
});

test('a pass that runs out of time ends, and the next ones go on from where it got to', async () => {
  for (let i = 0; i < 90; i++) {
    const { host } = await published(`slow${i}`);
    // Each host takes the whole 15 seconds, four at a time.
    host.whileRead = async () => void vi.setSystemTime(Date.now() + 15_000 / 4);
  }
  const seen = new Set<string>();
  for (let pass = 0; pass < 4; pass++) {
    vi.setSystemTime(Math.floor(Date.now() / HOUR) * HOUR);
    reads.length = 0;
    await hourly();
    expect(reads.length).toBeLessThan(65);
    for (const { url } of reads) seen.add(url);
  }
  expect(seen.size).toBe(90);
});

test('a paused show’s feed isn’t read, and an edit made meanwhile is built after it resumes', async () => {
  const { host, plan } = await published('paused');
  await plan({ state: 'paused', subscriptionId: 'sub_1' });
  host.title = 'Won';
  await hourly();
  await hourly();
  expect(reads).toEqual([]);
  await plan({ state: 'active', subscriptionId: 'sub_1' });
  expect((await Promise.resolve(hourly())).concat(await hourly())).toContain('paused');
});
