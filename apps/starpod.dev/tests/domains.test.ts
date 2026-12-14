import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { beforeAll, expect, test, vi } from 'vitest';

import { hue, type Show } from '../src/server/model';

// The domain section's server side on the fake platform and a scratch
// database: connect, verify, go live and remove.
const migrations = resolve('drizzle');
let store: typeof import('../src/server/db/store');
let domains: typeof import('../src/server/domains');
let platform: typeof import('../src/server/platform');

const settings = {
  blurb: 'b',
  description: 'd',
  people: [{ id: 'ada', name: 'Ada', bio: '', photo: 'ada.jpg', hosting: {}, exceptions: {} }],
  sponsors: [],
  platforms: {},
  rssFeed: 'https://example.com/feed.xml',
  theme: { accent: hue(292), mode: 'system' as const },
  analytics: true,
};

// Publishing reads the feed's episodes to write the site's cast.json.
const feedXml = `<rss><channel><title>Fixture</title><item><guid>ep-1</guid><title>One</title></item></channel></rss>`;
const realFetch = globalThis.fetch;
// A feed of its own for the cron test, which takes it down for a while.
const cronFeed = 'https://example.com/cron.xml';
let cronFeedDown = false;
// A feed that, while it's read, has the show's subscription end.
const cancelFeed = 'https://example.com/cancel.xml';
vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) =>
  String(input) === cancelFeed
    ? store.updateShow('canceling', { plan: { state: 'canceled', subscriptionId: 'sub_1' } }).then(() => new Response(feedXml))
    : String(input) === cronFeed && cronFeedDown
    ? Promise.resolve(new Response('', { status: 503 }))
    : String(input) === settings.rssFeed || String(input) === cronFeed
      ? Promise.resolve(new Response(feedXml))
      : realFetch(input, init)
);

const showFor = (id: string, plan: Show['plan']): Show => ({
  id,
  ownerId: 'u1',
  slug: id,
  feed: {
    url: 'https://example.com/feed.xml',
    title: 'Fixture',
    description: '',
    people: [],
    fingerprint: 'g:1'
  },
  draft: settings,
  // A trial cannot publish, so only a subscribed (or once subscribed) show has a site.
  published: plan.state === 'trial' ? null : settings,
  publication: null,
  projectId: null,
  plan
});

beforeAll(async () => {
  for (const key of [
    'VERCEL_TOKEN',
    'POLAR_ACCESS_TOKEN',
    'RESEND_API_KEY',
    'BLOB_READ_WRITE_TOKEN'
  ]) {
    delete process.env[key];
  }
  process.chdir(mkdtempSync(join(tmpdir(), 'starpod-domains-')));
  process.env.TURSO_DATABASE_URL = 'file:test.db';
  const { db } = await import('../src/server/db');
  await (
    await import('drizzle-orm/libsql/migrator')
  ).migrate(db, { migrationsFolder: migrations });
  const { user } = await import('../src/server/db/schema');
  await db
    .insert(user)
    .values({ id: 'u1', name: 'Ada', email: 'ada@example.com' });
  store = await import('../src/server/db/store');
  domains = await import('../src/server/domains');
  platform = await import('../src/server/platform');
});

const fakeDeployments = () =>
  existsSync('.data/fake-hosting.json')
    ? Object.values(
        JSON.parse(readFileSync('.data/fake-hosting.json', 'utf8'))
          .deployments as Record<string, { target: string; siteUrl?: string }>
      )
    : [];

test('an own apex domain shows its records, goes live once verified, and moves the site', async () => {
  const show = showFor('own', {
    state: 'active',
    subscriptionId: 'sub_1'
  });
  await store.saveShow(show);

  const connected = await domains.connectDomain(show, 'https://www.MyShow.fm/');
  if (!connected.ok) throw new Error(connected.message);
  expect(connected.value).toMatchObject({
    name: 'myshow.fm',
    www: 'www.myshow.fm',
    state: 'awaiting_dns',
    status: { tone: 'waiting', title: 'Waiting for your DNS…' }
  });
  expect(
    connected.value.records.map(({ type, name, found }) => ({
      type,
      name,
      found
    }))
  ).toEqual([
    { type: 'A', name: '@', found: false },
    { type: 'CNAME', name: 'www', found: false }
  ]);

  platform.fakeControls.verifyDomain!('myshow.fm');
  // Many tabs poll at once: one transition, one deploy.
  const views = await Promise.all(
    [1, 2, 3].map(() => domains.refreshDomain(show, 'myshow.fm'))
  );
  expect(views.map((view) => view?.status.title)).toEqual(
    Array(3).fill('Connected — HTTPS is on')
  );
  const production = fakeDeployments().filter((d) => d.target === 'production');
  expect(production).toEqual([
    expect.objectContaining({ siteUrl: 'https://myshow.fm' })
  ]);
  expect((await store.getDomain('myshow.fm'))!.domain).toEqual({
    state: 'live'
  });

  // Removing it moves the site back to its free address.
  expect(
    await domains.removeDomain((await store.getShow('own'))!, 'myshow.fm')
  ).toEqual({ ok: true, value: null });
  expect(fakeDeployments().at(-1)).toMatchObject({
    target: 'production',
    siteUrl: 'https://own.starpod.dev'
  });
});

test('on a trial the domain connects but the site is not published to it', async () => {
  const show = showFor('trial', { state: 'trial' });
  await store.saveShow(show);
  const before = fakeDeployments().length;
  await domains.connectDomain(show, 'trialshow.fm');
  platform.fakeControls.verifyDomain!('trialshow.fm');
  const view = await domains.refreshDomain(show, 'trialshow.fm');
  expect(view?.status.title).toBe(
    'Connected — goes live when you start Standard'
  );
  expect(fakeDeployments().length).toBe(before);
});

test('one domain per show, and never another show’s', async () => {
  const owner = showFor('owner', { state: 'trial' });
  await store.saveShow(owner);
  expect(await domains.connectDomain(owner, 'ownershow.fm')).toMatchObject({ ok: true });
  const other = showFor('other', { state: 'trial' });
  await store.saveShow(other);
  expect(await domains.connectDomain(other, 'ownershow.fm')).toMatchObject({
    ok: false,
    status: 409
  });
  expect(await domains.connectDomain(owner, 'second.fm')).toMatchObject({
    ok: false,
    message: expect.stringContaining('already uses ownershow.fm')
  });
  expect(await domains.connectDomain(owner, 'not a domain')).toMatchObject({
    ok: false,
    status: 400
  });
});

test('two tabs connecting different domains at once get one', async () => {
  const show = showFor('racing', { state: 'trial' });
  await store.saveShow(show);
  const results = await Promise.all([
    domains.connectDomain(show, 'racing-one.com'),
    domains.connectDomain(show, 'racing-two.com')
  ]);
  expect(results.filter((r) => r.ok)).toHaveLength(1);
  expect(results.find((r) => !r.ok)).toMatchObject({ status: 409 });
  expect(await store.domainsOf('racing')).toHaveLength(1);
});

test('a removal while connecting wins, and an interrupted attach resumes on retry', async () => {
  const show = showFor('claimed', { state: 'trial' });
  await store.saveShow(show);
  // An attempt that stopped after reserving the name, before attaching it.
  await store.addDomain('claimed', 'claimedshow.com', { state: 'awaiting_dns', records: [], attaching: 'stalled' });
  const resumed = await domains.connectDomain(show, 'claimedshow.com');
  expect(resumed).toMatchObject({ ok: true, value: { name: 'claimedshow.com', state: 'awaiting_dns' } });
  expect((await store.getDomain('claimedshow.com'))!.domain).not.toHaveProperty('attaching');
  // The stalled attempt can no longer finish, or roll back, over it.
  expect(await store.finishAttach('claimedshow.com', 'stalled', [])).toBe(false);
  expect(await store.dropAttach('claimedshow.com', 'stalled')).toBe(false);

  // Removed while another attempt is attaching: that attempt can't recreate it.
  await domains.removeDomain(show, 'claimedshow.com');
  await store.addDomain('claimed', 'claimedshow.com', { state: 'awaiting_dns', records: [], attaching: 'racing' });
  await store.deleteDomain('claimedshow.com');
  expect(await store.finishAttach('claimedshow.com', 'racing', [])).toBe(false);
  expect(await store.getDomain('claimedshow.com')).toBeUndefined();
});

test('an attach that fails is undone, and a retry connects cleanly', async () => {
  const show = showFor('undone', { state: 'trial' });
  await store.saveShow(show);
  const status = vi.spyOn(platform.platform.hosting, 'domainStatus').mockRejectedValueOnce(new Error('Vercel hiccup'));
  const detach = vi.spyOn(platform.platform.hosting, 'removeDomain');
  await expect(domains.connectDomain(show, 'undoneshow.com')).rejects.toThrow('Vercel hiccup');
  expect(detach).toHaveBeenCalledWith(expect.any(String), 'undoneshow.com');
  expect(await store.getDomain('undoneshow.com')).toBeUndefined();
  status.mockRestore();
  detach.mockRestore();
  expect(await domains.connectDomain(show, 'undoneshow.com')).toMatchObject({ ok: true });
});

test('a binding a stale undo took away comes back on the next refresh', async () => {
  const show = { ...showFor('healed', { state: 'trial' }), projectId: 'prj_healed' };
  await store.saveShow(show);
  expect(await domains.connectDomain(show, 'healedshow.com')).toMatchObject({ ok: true });
  await platform.platform.hosting.removeDomain('prj_healed', 'healedshow.com');
  const add = vi.spyOn(platform.platform.hosting, 'addDomain');
  expect(await domains.refreshDomain(show, 'healedshow.com')).toMatchObject({ name: 'healedshow.com' });
  expect(add).toHaveBeenCalledWith('prj_healed', 'healedshow.com');
  add.mockRestore();
});

test('a live domain whose binding a stale undo took away gets it back', async () => {
  const show = { ...showFor('healedlive', { state: 'active', subscriptionId: 'sub_1' }), projectId: 'prj_healedlive' };
  await store.saveShow(show);
  await store.addDomain('healedlive', 'healedlive.com', { state: 'live' });
  const add = vi.spyOn(platform.platform.hosting, 'addDomain');
  await domains.refreshDomain(show, 'healedlive.com');
  expect(add).toHaveBeenCalledWith('prj_healedlive', 'healedlive.com');
  add.mockRestore();
});

test('a refresh that a removal overtakes lets the binding go again', async () => {
  const show = { ...showFor('overtaken', { state: 'active', subscriptionId: 'sub_1' }), projectId: 'prj_overtaken' };
  await store.saveShow(show);
  await store.addDomain('overtaken', 'overtaken.com', { state: 'live' });
  // Removed while this refresh attaches.
  const add = vi.spyOn(platform.platform.hosting, 'addDomain').mockImplementationOnce(async () => {
    await store.deleteDomain('overtaken.com');
  });
  const remove = vi.spyOn(platform.platform.hosting, 'removeDomain');
  expect(await domains.refreshDomain(show, 'overtaken.com')).toBeNull();
  expect(remove).toHaveBeenCalledWith('prj_overtaken', 'overtaken.com');
  add.mockRestore();
  remove.mockRestore();
});

test('a stray record is named while DNS is wrong', async () => {
  const show = showFor('stray', { state: 'trial' });
  await store.saveShow(show);
  const connected = await domains.connectDomain(show, 'strayshow.com');
  expect(connected.ok && connected.value.status.title).toBe(
    'Found an old record pointing elsewhere — remove it'
  );
});

// The fingerprint of feedXml, which every build here reads.
const READ = 'ep-1:1';

test('a feed rebuild that fails is tried again on the next pass', async () => {
  const { redeployIfStale, refreshDeployment } = await import('../src/server/publish');
  const show = showFor('cron', { state: 'active', subscriptionId: 'sub_1' });
  await store.saveShow({ ...show, published: { ...settings, rssFeed: cronFeed } });
  cronFeedDown = true;
  await expect(redeployIfStale('cron', READ)).rejects.toThrow();
  cronFeedDown = false;
  expect((await store.getShow('cron'))!.feed.fingerprint).toBe('g:1');

  // Submitted, then failed while building: still not seen.
  const failed = (await redeployIfStale('cron', READ))!;
  const status = vi.spyOn(platform.platform.hosting, 'deploymentStatus');
  status.mockResolvedValueOnce({ state: 'error', message: 'Build failed' });
  await refreshDeployment(failed.id);
  expect((await store.getShow('cron'))!.feed.fingerprint).toBe('g:1');

  const retried = (await redeployIfStale('cron', READ))!;
  // One production build at a time.
  expect(await redeployIfStale('cron', READ)).toBeNull();
  status.mockResolvedValueOnce({ state: 'ready', url: 'https://cron.example' });
  await refreshDeployment(retried.id);
  // What is seen is what the build read.
  expect((await store.getShow('cron'))!.feed.fingerprint).toBe(READ);
  expect(await redeployIfStale('cron', READ)).toBeNull();
  status.mockRestore();
});

test('settings are published once their build is ready, and an older build never overwrites a newer one', async () => {
  const { deploy, refreshDeployment } = await import('../src/server/publish');
  const show = { ...showFor('ordered', { state: 'active', subscriptionId: 'sub_1' }), published: null };
  await store.saveShow(show);
  const first = await deploy(show, 'production', { ...settings, blurb: 'first' });
  const second = await deploy(show, 'production', { ...settings, blurb: 'second' });
  expect((await store.getShow('ordered'))!.published).toBeNull();

  const status = vi.spyOn(platform.platform.hosting, 'deploymentStatus');
  status.mockResolvedValue({ state: 'ready', url: 'https://ordered.example' });
  // Both turn ready at once, the newer one first.
  await Promise.all([refreshDeployment(second.id), refreshDeployment(first.id)]);
  expect((await store.getShow('ordered'))!.published?.blurb).toBe('second');
  status.mockRestore();
});

test('a rebuild of published settings gives way to a newer publish', async () => {
  const { deploy, rebuildPublished, refreshDeployment } = await import('../src/server/publish');
  const show = { ...showFor('overtaken', { state: 'active', subscriptionId: 'sub_1' }), published: null };
  await store.saveShow(show);
  const status = vi.spyOn(platform.platform.hosting, 'deploymentStatus');
  status.mockResolvedValue({ state: 'ready', url: 'https://overtaken.example' });
  await refreshDeployment((await deploy(show, 'production', { ...settings, blurb: 'old' })).id);
  const held = (await store.getShow('overtaken'))!;

  // The owner publishes while a rebuild still holds the old publication.
  await refreshDeployment((await deploy(held, 'production', { ...settings, blurb: 'new' })).id);
  expect(await rebuildPublished(held)).toBeNull();
  expect((await store.getShow('overtaken'))!.published?.blurb).toBe('new');

  // A rebuild of what is published now goes out, and keeps it published.
  const current = (await store.getShow('overtaken'))!;
  await refreshDeployment((await rebuildPublished(current))!.id);
  expect((await store.getShow('overtaken'))!.published?.blurb).toBe('new');
  status.mockRestore();
});

test('a rebuild yields while a Publish is being submitted, and a Publish waits its turn', async () => {
  const { deploy, rebuildPublished } = await import('../src/server/publish');
  // Published, so its project exists.
  const show = { ...showFor('locked', { state: 'active', subscriptionId: 'sub_1' }), projectId: 'prj_locked' };
  await store.saveShow(show);
  // A Publish holds the lock: submitted to the host, its row not yet saved.
  expect(await store.takeSubmitLock('locked', 'publish')).toBe(true);
  expect(await rebuildPublished(show)).toBeNull();
  expect(await store.deploymentsOf('locked')).toEqual([]);

  setTimeout(() => void store.releaseSubmitLock('locked', 'publish'), 700);
  const waited = await deploy(show, 'production', settings);
  expect(waited).toMatchObject({ target: 'production', state: 'building' });
  // Released after use: the next one goes straight out.
  expect(await store.takeSubmitLock('locked', 'next')).toBe(true);
  await store.releaseSubmitLock('locked', 'next');
});

test('a Publish the host took but Studio never recorded holds off rebuilds, then counts as failed', async () => {
  const { rebuildPublished, refreshDeployment } = await import('../src/server/publish');
  const show = showFor('unrecorded', { state: 'active', subscriptionId: 'sub_1' });
  await store.saveShow(show);
  const pending = (startedAt: Date) => ({
    state: 'building' as const,
    id: `pending:${startedAt.getTime()}`,
    target: 'production' as const,
    startedAt: startedAt.toISOString(),
    publishes: { seq: 99, build: 99, settings, siteUrl: 'https://unrecorded.starpod.dev', fingerprint: READ }
  });
  const fresh = pending(new Date());
  await store.saveDeployment('unrecorded', fresh);
  expect(await rebuildPublished(show)).toBeNull();
  expect(await refreshDeployment(fresh.id)).toMatchObject({ state: 'building' });

  const stale = pending(new Date(Date.now() - 11 * 60_000));
  await store.saveDeployment('unrecorded', stale);
  expect(await refreshDeployment(stale.id)).toMatchObject({ state: 'error' });
});

test('a Publish the host refuses leaves nothing pending', async () => {
  const { deploy } = await import('../src/server/publish');
  const show = showFor('refused', { state: 'active', subscriptionId: 'sub_1' });
  await store.saveShow(show);
  const submit = vi.spyOn(platform.platform.hosting, 'deploy').mockRejectedValueOnce(new Error('Vercel is down'));
  await expect(deploy(show, 'production', settings)).rejects.toThrow('Vercel is down');
  submit.mockRestore();
  expect(await store.deploymentsOf('refused')).toEqual([]);
});

test('builds nobody watched are settled by the sweep', async () => {
  const { deploy, refreshBuildingDeployments } = await import('../src/server/publish');
  const show = { ...showFor('unwatched', { state: 'active', subscriptionId: 'sub_1' }), published: null };
  await store.saveShow(show);
  const deployment = await deploy(show, 'production', { ...settings, blurb: 'unwatched' });
  const status = vi.spyOn(platform.platform.hosting, 'deploymentStatus');
  status.mockResolvedValue({ state: 'ready', url: 'https://unwatched.example' });
  await refreshBuildingDeployments();
  status.mockRestore();
  expect(await store.getDeployment(deployment.id)).toMatchObject({ state: 'ready' });
  expect((await store.getShow('unwatched'))!.published?.blurb).toBe('unwatched');
});

test('a site still built for its old address is rebuilt by the next pass', async () => {
  const { deploy, redeployIfStale, refreshDeployment } = await import('../src/server/publish');
  const show = showFor('moved', { state: 'active', subscriptionId: 'sub_1' });
  await store.saveShow(show);
  const status = vi.spyOn(platform.platform.hosting, 'deploymentStatus');
  status.mockResolvedValue({ state: 'ready', url: 'https://moved.example' });
  await refreshDeployment((await deploy(show, 'production', settings)).id);
  expect(await redeployIfStale('moved', READ)).toBeNull();

  // The domain went live but its rebuild never happened.
  await store.saveDomain('moved', 'movedshow.com', { state: 'live' });
  const rebuilt = (await redeployIfStale('moved', READ))!;
  expect(rebuilt).toMatchObject({ target: 'production' });
  await refreshDeployment(rebuilt.id);
  expect((await store.getShow('moved'))!.publication?.siteUrl).toBe('https://movedshow.com');
  expect(await redeployIfStale('moved', READ)).toBeNull();
  status.mockRestore();
});

test('a production build not yet recorded as published still counts as a site', async () => {
  const { deploy } = await import('../src/server/publish');
  const show = { ...showFor('pending', { state: 'active', subscriptionId: 'sub_1' }), published: null };
  await store.saveShow(show);
  await deploy(show, 'production', settings);
  const lapsed = { ...show, plan: { state: 'canceled' as const, subscriptionId: 'sub_1' } };
  await store.updateShow('pending', { plan: lapsed.plan });
  expect(await domains.connectDomain(lapsed, 'pendingshow.com')).toMatchObject({ ok: false, status: 402 });
});

test('a site whose plan ended connects no new domain', async () => {
  const show = showFor('lapsed', { state: 'canceled', subscriptionId: 'sub_1' });
  await store.saveShow(show);
  expect(await domains.connectDomain(show, 'lapsedshow.com')).toMatchObject({ ok: false, status: 402 });
  expect(await store.getDomain('lapsedshow.com')).toBeUndefined();
});

test('a production build is refused if the plan ends while it is prepared', async () => {
  const { deploy, CannotGoLive } = await import('../src/server/publish');
  const show = showFor('canceling', { state: 'active', subscriptionId: 'sub_1' });
  await store.saveShow(show);
  await expect(deploy(show, 'production', { ...settings, rssFeed: cancelFeed })).rejects.toBeInstanceOf(CannotGoLive);
});
