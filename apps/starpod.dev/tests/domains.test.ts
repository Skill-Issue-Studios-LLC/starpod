import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { beforeAll, expect, test, vi } from 'vitest';

import { parseFeed } from '../src/server/feed';
import { hue, type Show } from '../src/server/model';
import type { BillingEvent } from '../src/server/platform/types';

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
// A feed the test of failing rebuilds adds episodes to.
const growingFeed = 'https://example.com/growing.xml';
let episodes = 1;
let growingPage: string | undefined;
let onGrowingRead: (() => Promise<void>) | undefined;
const growingXml = () =>
  `<rss><channel><title>Fixture</title>${Array.from({ length: episodes }, (_, i) => `<item><guid>ep-${episodes - i}</guid><title>Episode ${episodes - i}</title></item>`).join('')}</channel></rss>`;
// A feed that, while it's read, has the show's subscription end.
const cancelFeed = 'https://example.com/cancel.xml';
vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) =>
  String(input) === growingFeed
    ? Promise.resolve(onGrowingRead?.()).then(() => new Response(growingPage ?? growingXml()))
    : String(input) === cancelFeed
    ? store.changePlan('canceling', () => ({ state: 'canceled', subscriptionId: 'sub_1' })).then(() => new Response(feedXml))
    : String(input) === cronFeed && cronFeedDown
    ? Promise.resolve(new Response('', { status: 503 }))
    : String(input) === settings.rssFeed || String(input) === cronFeed
      ? Promise.resolve(new Response(feedXml))
      : realFetch(input, init)
);

// What the hourly pass leaves running: the emails to owners.
const left: Promise<unknown>[] = [];
vi.mock('@vercel/functions', () => ({ waitUntil: (work: Promise<unknown>) => void left.push(work) }));
/** An hourly pass's look at the show, and what it leaves running. */
const hourly = async (showId: string, fingerprint: string) => {
  const { redeployIfStale } = await import('../src/server/publish');
  const sent = await redeployIfStale(showId, fingerprint);
  await Promise.all(left.splice(0));
  return sent;
};

/** Adds the TXT record that shows `name` is the show's. */
const prove = async (show: Pick<Show, 'id' | 'ownerId'>, name: string) => {
  const { proofRecord } = await import('../src/server/domain-proof');
  const { hostOf } = await import('../src/lib/dns-check');
  const record = proofRecord(show, name);
  await platform.fakeControls.addTxtRecord!(hostOf(record, name), record.value);
};

/** Connects a domain whose TXT record is there already, for what comes after. */
const connect = async (show: Show, input: string) => {
  const { parseDomain } = await import('../src/lib/domain-name');
  const parsed = parseDomain(input, 'starpod.studio');
  if (parsed.ok) await prove(show, parsed.domain.name);
  return domains.connectDomain(show, input);
};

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
  claimToken: null,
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
  process.env.TURSO_DATABASE_URL = ':memory:';
  const { db } = await import('../src/server/db');
  await (
    await import('drizzle-orm/libsql/migrator')
  ).migrate(db, { migrationsFolder: migrations });
  const { user } = await import('../src/server/db/schema');
  await db
    .insert(user)
    .values([
      { id: 'u1', name: 'Ada', email: 'ada@example.com' },
      { id: 'u2', name: 'Grace', email: 'grace@example.com' }
    ]);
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

  const connected = await connect(show, 'https://www.MyShow.fm/');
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

  await platform.fakeControls.verifyDomain!('myshow.fm');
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
    siteUrl: 'https://own.starpod.studio'
  });
});

test('on a trial the domain connects but the site is not published to it', async () => {
  const show = showFor('trial', { state: 'trial' });
  await store.saveShow(show);
  const before = fakeDeployments().length;
  await connect(show, 'trialshow.fm');
  await platform.fakeControls.verifyDomain!('trialshow.fm');
  const view = await domains.refreshDomain(show, 'trialshow.fm');
  expect(view?.status.title).toBe(
    'Connected — goes live when you start Standard'
  );
  expect(fakeDeployments().length).toBe(before);
});

test('one domain per show, and never another show’s', async () => {
  const owner = showFor('owner', { state: 'trial' });
  await store.saveShow(owner);
  expect(await connect(owner, 'ownershow.fm')).toMatchObject({ ok: true });
  const other = showFor('other', { state: 'trial' });
  await store.saveShow(other);
  expect(await connect(other, 'ownershow.fm')).toMatchObject({
    ok: false,
    status: 409
  });
  expect(await connect(owner, 'second.fm')).toMatchObject({
    ok: false,
    message: expect.stringContaining('already uses ownershow.fm')
  });
  expect(await connect(owner, 'not a domain')).toMatchObject({
    ok: false,
    status: 400
  });
});

test('two tabs connecting different domains at once get one', async () => {
  const show = showFor('racing', { state: 'trial' });
  await store.saveShow(show);
  const results = await Promise.all([
    connect(show, 'racing-one.com'),
    connect(show, 'racing-two.com')
  ]);
  expect(results.filter((r) => r.ok)).toHaveLength(1);
  expect(results.find((r) => !r.ok)).toMatchObject({ status: 409 });
  expect(await store.domainsOf('racing')).toHaveLength(1);
});

test('connecting again finishes an attach that stopped, unless the plan has lapsed', async () => {
  const show = showFor('resumed', { state: 'trial' });
  await store.saveShow(show);
  // Connecting stopped after recording the name, before the host had it.
  await store.addDomain('resumed', 'resumedshow.com', { state: 'awaiting_dns', records: [], attaching: true });
  const add = vi.spyOn(platform.platform.hosting, 'addDomain');
  const resumed = await connect(show, 'resumedshow.com');
  expect(resumed).toMatchObject({ ok: true, value: { name: 'resumedshow.com', state: 'awaiting_dns' } });
  expect(add).toHaveBeenCalledWith(expect.any(String), 'resumedshow.com');
  expect((await store.getDomain('resumedshow.com'))!.domain).not.toHaveProperty('attaching');
  add.mockRestore();

  const lapsed = { ...showFor('lapsedresume', { state: 'canceled', subscriptionId: 'sub_1' }), published: settings };
  await store.saveShow(lapsed);
  await store.addDomain('lapsedresume', 'lapsedresume.com', { state: 'awaiting_dns', records: [], attaching: true });
  expect(await connect(lapsed, 'lapsedresume.com')).toMatchObject({ ok: false, status: 402 });
});

test('connect, refresh and remove take turns on a show’s domain', async () => {
  const show = { ...showFor('turns', { state: 'trial' }), projectId: 'prj_turns' };
  await store.saveShow(show);
  expect(await connect(show, 'turnsshow.com')).toMatchObject({ ok: true });

  // While another request changes the domain, a refresh shows it as it
  // stands, without asking the host.
  expect(await store.takeLock('domain', 'turns', 'other')).toBe(true);
  const status = vi.spyOn(platform.platform.hosting, 'domainStatus');
  expect(await domains.refreshDomain(show, 'turnsshow.com')).toMatchObject({ name: 'turnsshow.com' });
  expect(status).not.toHaveBeenCalled();
  status.mockRestore();

  // A removal waits its turn, then removes.
  setTimeout(() => void store.releaseLock('domain', 'turns', 'other'), 700);
  const started = Date.now();
  expect(await domains.removeDomain(show, 'turnsshow.com')).toEqual({ ok: true, value: null });
  expect(Date.now() - started).toBeGreaterThanOrEqual(500);
  expect(await store.getDomain('turnsshow.com')).toBeUndefined();
  // A second removal finds nothing to remove, and touches no one else's row.
  expect(await domains.removeDomain(show, 'turnsshow.com')).toMatchObject({ ok: false, status: 404 });
});

test('a domain on another project stays there when connecting it here fails', async () => {
  const show = showFor('refused', { state: 'trial' });
  await store.saveShow(show);
  const { hosting } = platform.platform;
  // Attached there by a request that stalled: Studio has no record of it.
  await hosting.addDomain('prj_other', 'heldshow.com');
  const adding = vi.spyOn(hosting, 'addDomain');
  expect(await connect(show, 'heldshow.com')).toMatchObject({ ok: true, value: { proving: true } });
  await expect(adding.mock.results[0].value).rejects.toThrow('on another project');
  adding.mockRestore();
  expect(await hosting.listDomains('prj_other')).toEqual(['heldshow.com']);
});

test('a claim waits for a domain change, and the former owner can change none after it', async () => {
  const before = showFor('claimed', { state: 'trial' });
  await store.saveShow(before);
  expect(await connect(before, 'claimedshow.com')).toMatchObject({ ok: true });
  await platform.fakeControls.verifyDomain!('claimedshow.com');
  expect(await domains.refreshDomain(before, 'claimedshow.com')).toMatchObject({ state: 'live' });
  await store.setClaimToken('claimed', 'u1', 'tok-claimed');

  const { handOver } = domains;
  expect(await store.takeLock('domain', 'claimed', 'connecting')).toBe(true);
  const claim = handOver('claimed', 'tok-claimed', 'u2');
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect((await store.getShow('claimed'))!.ownerId).toBe('u1');
  await store.releaseLock('domain', 'claimed', 'connecting');
  expect(await claim).toMatchObject({ ownerId: 'u2' });

  // `before` is the show as the former owner's late requests read it.
  const detach = vi.spyOn(platform.platform.hosting, 'removeDomain');
  expect(await domains.removeDomain(before, 'claimedshow.com')).toMatchObject({ ok: false, status: 404 });
  expect(detach).not.toHaveBeenCalled();
  detach.mockRestore();
  const now = (await store.getShow('claimed'))!;
  expect(await domains.removeDomain(now, 'claimedshow.com')).toEqual({ ok: true, value: null });
  expect(await connect(before, 'lateclaim.com')).toMatchObject({ ok: false, status: 404 });
  expect(await store.getDomain('lateclaim.com')).toBeUndefined();
});

test('a claim that never gets its turn says so, and its link still works', async () => {
  await store.saveShow(showFor('busyclaim', { state: 'trial' }));
  await store.setClaimToken('busyclaim', 'u1', 'tok-busyclaim');
  const { POST } = await import('../src/pages/api/claim/[token]');
  const press = async () =>
    (await POST({
      params: { token: 'tok-busyclaim' },
      locals: { signedIn: { user: { id: 'u2' } } },
      redirect: (to: string, status: number) => new Response(null, { status, headers: { location: to } })
    } as never)) as Response;

  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    expect(await store.takeLock('domain', 'busyclaim', 'connecting')).toBe(true);
    // It has begun to wait once it has asked for the lock.
    const asked = vi.spyOn(store, 'takeLock');
    const pressed = press();
    await vi.waitFor(() => expect(asked).toHaveBeenCalled());
    asked.mockRestore();
    vi.setSystemTime(Date.now() + 16_000);
    expect((await pressed).headers.get('location')).toBe('/claim/tok-busyclaim?again');
  } finally {
    vi.useRealTimers();
  }
  await store.releaseLock('domain', 'busyclaim', 'connecting');
  expect((await press()).headers.get('location')).toBe('/app/busyclaim');
  // Spent now, which the claim page says without `again`.
  expect(await domains.handOver('busyclaim', 'tok-busyclaim', 'u3')).toBeUndefined();
});

test('a claim leaves the former owner’s unfinished domain behind, and needs it detached', async () => {
  const show = showFor('unfinished', { state: 'trial' });
  await store.saveShow(show);
  expect(await connect(show, 'unfinished.com')).toMatchObject({ ok: true });
  await store.setClaimToken('unfinished', 'u1', 'tok-unfinished');

  const detach = vi.spyOn(platform.platform.hosting, 'removeDomain').mockRejectedValueOnce(new Error('Vercel hiccup'));
  await expect(domains.handOver('unfinished', 'tok-unfinished', 'u2')).rejects.toThrow('Vercel hiccup');
  expect((await store.getShow('unfinished'))!.ownerId).toBe('u1');

  expect(await domains.handOver('unfinished', 'tok-unfinished', 'u2')).toMatchObject({ ownerId: 'u2' });
  expect(detach).toHaveBeenLastCalledWith(expect.any(String), 'unfinished.com');
  detach.mockRestore();
  expect(await store.getDomain('unfinished.com')).toBeUndefined();
  // A spent link touches nothing.
  expect(await domains.handOver('unfinished', 'tok-unfinished', 'u1')).toBeUndefined();
});

test('a claim refused after the domain was detached puts it back', async () => {
  const show = showFor('unclaimed', { state: 'trial' });
  await store.saveShow(show);
  expect(await connect(show, 'unclaimed.com')).toMatchObject({ ok: true });
  await store.setClaimToken('unclaimed', 'u1', 'tok-unclaimed');
  const { projectId } = (await store.getShow('unclaimed'))!;

  // The owner subscribes while the claim is taking the domain off.
  const { hosting } = platform.platform;
  const detach = vi.spyOn(hosting, 'removeDomain').mockImplementationOnce(async (project, name) => {
    await store.changePlan('unclaimed', () => ({ state: 'active', subscriptionId: 'sub_unclaimed' }));
    await hosting.removeDomain(project, name);
  });
  expect(await domains.handOver('unclaimed', 'tok-unclaimed', 'u2')).toBeUndefined();
  expect(detach).toHaveBeenCalledWith(projectId, 'unclaimed.com');
  detach.mockRestore();
  expect(await store.getShow('unclaimed')).toMatchObject({ ownerId: 'u1', plan: { state: 'active' } });
  expect(await store.getDomain('unclaimed.com')).toMatchObject({ showId: 'unclaimed' });
  expect([...(await hosting.listDomains(projectId!))].sort()).toEqual(['unclaimed.com', 'www.unclaimed.com']);
});

test('a claim that fails after the domain was detached puts it back', async () => {
  const show = showFor('dbhiccup', { state: 'trial' });
  await store.saveShow(show);
  expect(await connect(show, 'dbhiccup.com')).toMatchObject({ ok: true });
  await store.setClaimToken('dbhiccup', 'u1', 'tok-dbhiccup');
  const { projectId } = (await store.getShow('dbhiccup'))!;
  const { db } = await import('../src/server/db');
  const batch = vi.spyOn(db, 'batch').mockRejectedValueOnce(new Error('Turso hiccup'));
  await expect(domains.handOver('dbhiccup', 'tok-dbhiccup', 'u2')).rejects.toThrow('Turso hiccup');
  batch.mockRestore();
  expect((await store.getShow('dbhiccup'))!.ownerId).toBe('u1');
  expect([...(await platform.platform.hosting.listDomains(projectId!))].sort()).toEqual(['dbhiccup.com', 'www.dbhiccup.com']);
});

test('a domain that was live and is checked again goes with the claimed show', async () => {
  const show = showFor('keptclaim', { state: 'trial' });
  await store.saveShow(show);
  await store.addDomain('keptclaim', 'keptclaim.com', { state: 'awaiting_dns', records: [], kept: true });
  await store.setClaimToken('keptclaim', 'u1', 'tok-keptclaim');
  expect(await domains.handOver('keptclaim', 'tok-keptclaim', 'u2')).toMatchObject({ ownerId: 'u2' });
  expect(await store.getDomain('keptclaim.com')).toMatchObject({ showId: 'keptclaim', domain: { kept: true } });
});

test('a claim that lost the domain lock changes nothing', async () => {
  const show = showFor('overtaken', { state: 'trial' });
  await store.saveShow(show);
  await store.addDomain('overtaken', 'overtaken.com', { state: 'awaiting_dns', records: [] });
  await store.setClaimToken('overtaken', 'u1', 'tok-overtaken');
  expect(await store.takeLock('domain', 'overtaken', 'successor')).toBe(true);
  expect(await store.claimShow('tok-overtaken', 'u2', 'stalled')).toBeUndefined();
  expect(await store.getShow('overtaken')).toMatchObject({ ownerId: 'u1', claimToken: 'tok-overtaken' });
  expect(await store.getDomain('overtaken.com')).toBeDefined();
  await store.releaseLock('domain', 'overtaken', 'successor');
});

test('remove detaches from a project set up after the caller read the show', async () => {
  const stale = showFor('latesetup', { state: 'trial' });
  await store.saveShow(stale);
  expect(await connect(stale, 'latesetup.com')).toMatchObject({ ok: true });
  const projectId = (await store.getShow('latesetup'))!.projectId;
  expect(projectId).toBeTruthy();
  const detach = vi.spyOn(platform.platform.hosting, 'removeDomain');
  // `stale` has no projectId; Remove reads the show again.
  await domains.removeDomain(stale, 'latesetup.com');
  expect(detach).toHaveBeenCalledWith(projectId, 'latesetup.com');
  detach.mockRestore();
});

test('a connect the host fails keeps the name, takes the binding off, and says so', async () => {
  const show = showFor('undone', { state: 'trial' });
  await store.saveShow(show);
  const status = vi.spyOn(platform.platform.hosting, 'domainStatus').mockRejectedValueOnce(new Error('Vercel hiccup'));
  const detach = vi.spyOn(platform.platform.hosting, 'removeDomain');
  expect(await connect(show, 'undoneshow.com')).toMatchObject({
    ok: true,
    value: { proving: true, status: { title: 'The domain is yours, but setting it up failed' } }
  });
  expect(detach).toHaveBeenCalledWith(expect.any(String), 'undoneshow.com');
  status.mockRestore();
  detach.mockRestore();
  const { projectId } = (await store.getShow('undone'))!;
  expect(await platform.platform.hosting.listDomains(projectId!)).toEqual([]);
  // Still the show's, so the card's next check finishes it.
  expect((await store.getDomain('undoneshow.com'))!.domain).toMatchObject({ attaching: true });
  expect(await domains.refreshDomain(show, 'undoneshow.com')).toMatchObject({ proving: false });
});

test('a holder whose lease was taken over can no longer write the domain', async () => {
  const show = showFor('fencedwrite', { state: 'trial' });
  await store.saveShow(show);
  await store.addDomain('fencedwrite', 'fencedwrite.com', { state: 'awaiting_dns', records: [] });
  expect(await store.takeLock('domain', 'fencedwrite', 'stalled')).toBe(true);
  await store.releaseLock('domain', 'fencedwrite', 'stalled');
  expect(await store.takeLock('domain', 'fencedwrite', 'successor')).toBe(true);
  expect(await store.moveDomain('fencedwrite', 'fencedwrite.com', 'awaiting_dns', { state: 'live' }, 'stalled')).toBe(false);
  expect(await store.deleteDomain('fencedwrite', 'fencedwrite.com', 'stalled')).toBe(false);
  expect(await store.moveDomain('fencedwrite', 'fencedwrite.com', 'awaiting_dns', { state: 'live' }, 'successor')).toBe(true);
  await store.releaseLock('domain', 'fencedwrite', 'successor');
});

test('the hourly pass takes back a binding Studio has no record of', async () => {
  const show = showFor('strays', { state: 'trial' });
  await store.saveShow(show);
  expect(await connect(show, 'kept.com')).toMatchObject({ ok: true });
  const fresh = (await store.getShow('strays'))!;
  const projectId = fresh.projectId!;
  // Attached by a connect that stalled past its lease, after Remove.
  await platform.platform.hosting.addDomain(projectId, 'stray.com');
  expect(await domains.reconcileDomains(fresh)).toEqual({ removed: ['stray.com'], restored: [], released: [] });
  const left = await platform.platform.hosting.listDomains(projectId);
  expect(left).toContain('kept.com');
  expect(left).toContain('www.kept.com');
  expect(left).not.toContain('stray.com');
});

test('a lapsed site’s pending domain is not verified until the plan may go live', async () => {
  const show = { ...showFor('lapsedpending', { state: 'canceled', subscriptionId: 'sub_1' }), published: settings, projectId: 'prj_lp' };
  await store.saveShow(show);
  await store.addDomain('lapsedpending', 'lapsedpending.com', { state: 'awaiting_dns', records: [] });
  const status = vi.spyOn(platform.platform.hosting, 'domainStatus');
  expect(await domains.refreshDomain(show, 'lapsedpending.com')).toMatchObject({ state: 'awaiting_dns' });
  expect(status).not.toHaveBeenCalled();
  status.mockRestore();
});

test('a remove that fails halfway puts the domain back whole', async () => {
  const show = showFor('halfway', { state: 'trial' });
  await store.saveShow(show);
  expect(await connect(show, 'halfway.com')).toMatchObject({ ok: true });
  const projectId = (await store.getShow('halfway'))!.projectId!;
  const real = platform.platform.hosting.removeDomain;
  const remove = vi.spyOn(platform.platform.hosting, 'removeDomain').mockImplementation(async (id, name) => {
    if (name === 'halfway.com') throw new Error('Vercel hiccup');
    return real(id, name);
  });
  await expect(domains.removeDomain(show, 'halfway.com')).rejects.toThrow('Vercel hiccup');
  remove.mockRestore();
  expect(await platform.platform.hosting.listDomains(projectId)).toContain('www.halfway.com');
  expect(await store.getDomain('halfway.com')).toBeDefined();
});

test('a twin a failed remove could not put back is restored by the hourly pass', async () => {
  const show = showFor('unrestored', { state: 'trial' });
  await store.saveShow(show);
  expect(await connect(show, 'unrestored.com')).toMatchObject({ ok: true });
  const fresh = (await store.getShow('unrestored'))!;
  const projectId = fresh.projectId!;
  const real = platform.platform.hosting.removeDomain;
  const remove = vi.spyOn(platform.platform.hosting, 'removeDomain').mockImplementation(async (id, name) => {
    if (name === 'unrestored.com') throw new Error('Vercel hiccup');
    return real(id, name);
  });
  // Putting it back fails too.
  const add = vi.spyOn(platform.platform.hosting, 'addDomain').mockRejectedValue(new Error('Vercel down'));
  await expect(domains.removeDomain(show, 'unrestored.com')).rejects.toThrow('Vercel hiccup');
  remove.mockRestore();
  add.mockRestore();
  expect(await platform.platform.hosting.listDomains(projectId)).not.toContain('www.unrestored.com');
  expect(await domains.reconcileDomains(fresh)).toEqual({ removed: [], restored: ['unrestored.com'], released: [] });
  expect(await platform.platform.hosting.listDomains(projectId)).toContain('www.unrestored.com');
});

test('a connect whose lease lapses mid-attach loses to Remove, and the hourly pass takes its binding back', async () => {
  const show = showFor('lapsedlease', { state: 'trial' });
  await store.saveShow(show);
  // Set up first, so the stall below happens in the attach itself.
  await store.updateShow('lapsedlease', { projectId: await platform.platform.hosting.ensureProject({ slug: 'lapsedlease', createdAt: new Date() }, async () => true) });
  const real = platform.platform.hosting.addDomain;
  const realNow = Date.now;
  let stalled = false;
  const add = vi.spyOn(platform.platform.hosting, 'addDomain').mockImplementation(async (id, name, redirectTo) => {
    if (!stalled && name === 'lapsedlease.com') {
      stalled = true;
      // Connect stalls past its lease right after renewing it: Remove
      // takes the lock over and deletes the row.
      const later = realNow() + 3 * 60_000;
      vi.spyOn(Date, 'now').mockImplementation(() => later);
      expect(await domains.removeDomain(show, 'lapsedlease.com')).toEqual({ ok: true, value: null });
      vi.mocked(Date.now).mockRestore();
    }
    return real(id, name, redirectTo);
  });
  // Connect resumes, attaches late, and loses: it can't record or undo.
  await expect(connect(show, 'lapsedlease.com')).rejects.toThrow('changed by another request');
  add.mockRestore();
  expect(await store.getDomain('lapsedlease.com')).toBeUndefined();
  const fresh = (await store.getShow('lapsedlease'))!;
  expect(await platform.platform.hosting.listDomains(fresh.projectId!)).toContain('lapsedlease.com');
  expect(await domains.reconcileDomains(fresh)).toMatchObject({ removed: expect.arrayContaining(['lapsedlease.com']) });
  expect(await platform.platform.hosting.listDomains(fresh.projectId!)).not.toContain('lapsedlease.com');
});

test('a live domain that comes back unverified waits for DNS again', async () => {
  const show = showFor('reverify', { state: 'trial' });
  await store.saveShow(show);
  expect(await connect(show, 'reverify.com')).toMatchObject({ ok: true });
  const fresh = (await store.getShow('reverify'))!;
  const entry = (await store.getDomain('reverify.com'))!;
  // Live, then its binding is lost; the fake re-adds it unverified.
  expect(await store.takeLock('domain', 'reverify', 'setup')).toBe(true);
  expect(await store.moveDomain('reverify', 'reverify.com', entry.domain.state, { state: 'live' }, 'setup')).toBe(true);
  await store.releaseLock('domain', 'reverify', 'setup');
  await platform.platform.hosting.removeDomain(fresh.projectId!, 'reverify.com');
  expect(await domains.reconcileDomains(fresh)).toMatchObject({ restored: ['reverify.com'] });
  expect((await store.getDomain('reverify.com'))!.domain).toMatchObject({ state: 'awaiting_dns' });
});

test('a request that lost its lease cannot reserve a name', async () => {
  const show = showFor('reserve', { state: 'trial' });
  await store.saveShow(show);
  expect(await store.reserveDomain('reserve', 'reserve.com', { state: 'awaiting_dns', records: [] }, 'stale')).toBe(false);
  expect(await store.takeLock('domain', 'reserve', 'holder')).toBe(true);
  expect(await store.reserveDomain('reserve', 'reserve.com', { state: 'awaiting_dns', records: [] }, 'holder')).toBe(true);
  await store.releaseLock('domain', 'reserve', 'holder');
});

test('a revocation that lands while the project is set up stops the connect', async () => {
  const show = { ...showFor('revoked', { state: 'active', subscriptionId: 'sub_1' }), published: settings };
  await store.saveShow(show);
  const real = platform.platform.hosting.ensureProject;
  const setup = vi.spyOn(platform.platform.hosting, 'ensureProject').mockImplementation(async (slug, mayDeploy) => {
    await store.changePlan('revoked', () => ({ state: 'canceled', subscriptionId: 'sub_1' }));
    return real(slug, mayDeploy);
  });
  const add = vi.spyOn(platform.platform.hosting, 'addDomain');
  expect(await connect(show, 'revoked.com')).toMatchObject({ ok: false, status: 402 });
  expect(add).not.toHaveBeenCalledWith(expect.any(String), 'revoked.com');
  expect(await store.getDomain('revoked.com')).toBeUndefined();
  setup.mockRestore();
  add.mockRestore();
});

test('a restored live domain whose status read fails is checked again by refresh, even on a lapsed plan', async () => {
  const show = { ...showFor('keptlive', { state: 'active', subscriptionId: 'sub_1' }), published: settings };
  await store.saveShow(show);
  expect(await connect(show, 'keptlive.com')).toMatchObject({ ok: true });
  await platform.fakeControls.verifyDomain!('keptlive.com');
  expect(await domains.refreshDomain(show, 'keptlive.com')).toMatchObject({ state: 'live' });
  // Lapsed and published, then its binding is lost.
  await store.changePlan('keptlive', () => ({ state: 'canceled', subscriptionId: 'sub_1' }));
  const fresh = (await store.getShow('keptlive'))!;
  await platform.platform.hosting.removeDomain(fresh.projectId!, 'keptlive.com');
  const status = vi.spyOn(platform.platform.hosting, 'domainStatus').mockRejectedValueOnce(new Error('Vercel hiccup'));
  await expect(domains.reconcileDomains(fresh)).rejects.toThrow('Vercel hiccup');
  status.mockRestore();
  // Still the site's address, waiting to be checked again.
  expect((await store.getDomain('keptlive.com'))!.domain).toMatchObject({ state: 'awaiting_dns', kept: true });
  const { siteUrl } = await import('../src/server/publish');
  expect(await siteUrl(fresh)).toBe('https://keptlive.com');
  await platform.fakeControls.verifyDomain!('keptlive.com');
  expect(await domains.refreshDomain(fresh, 'keptlive.com')).toMatchObject({ state: 'live' });
});

test('a failed remove does not attach a pending domain Connect would refuse', async () => {
  const show = { ...showFor('norestore', { state: 'canceled', subscriptionId: 'sub_1' }), published: settings, projectId: 'prj_norestore' };
  await store.saveShow(show);
  await store.addDomain('norestore', 'norestore.com', { state: 'awaiting_dns', records: [] });
  const remove = vi.spyOn(platform.platform.hosting, 'removeDomain').mockRejectedValue(new Error('Vercel hiccup'));
  const add = vi.spyOn(platform.platform.hosting, 'addDomain');
  await expect(domains.removeDomain(show, 'norestore.com')).rejects.toThrow('Vercel hiccup');
  expect(add).not.toHaveBeenCalled();
  remove.mockRestore();
  add.mockRestore();
});

test('an apex goes live only once its www twin is verified too', async () => {
  const show = showFor('twinwait', { state: 'trial' });
  await store.saveShow(show);
  expect(await connect(show, 'twinwait.com')).toMatchObject({ ok: true });
  const real = platform.platform.hosting.domainStatus;
  const status = vi.spyOn(platform.platform.hosting, 'domainStatus').mockImplementation(async (id, name) =>
    name === 'www.twinwait.com'
      ? { verified: false, misconfigured: true, records: [] }
      : { ...(await real(id, name)), verified: true, misconfigured: false }
  );
  expect(await domains.refreshDomain(show, 'twinwait.com')).toMatchObject({ state: 'awaiting_dns' });
  status.mockRestore();
});

test('a kept address whose reattach failed is retried by the hourly pass on a lapsed plan', async () => {
  const show = { ...showFor('keptretry', { state: 'active', subscriptionId: 'sub_1' }), published: settings };
  await store.saveShow(show);
  expect(await connect(show, 'keptretry.com')).toMatchObject({ ok: true });
  await platform.fakeControls.verifyDomain!('keptretry.com');
  expect(await domains.refreshDomain(show, 'keptretry.com')).toMatchObject({ state: 'live' });
  await store.changePlan('keptretry', () => ({ state: 'canceled', subscriptionId: 'sub_1' }));
  const fresh = (await store.getShow('keptretry'))!;
  await platform.platform.hosting.removeDomain(fresh.projectId!, 'keptretry.com');
  const add = vi.spyOn(platform.platform.hosting, 'addDomain').mockRejectedValueOnce(new Error('Vercel hiccup'));
  await expect(domains.reconcileDomains(fresh)).rejects.toThrow('Vercel hiccup');
  add.mockRestore();
  expect((await store.getDomain('keptretry.com'))!.domain).toMatchObject({ kept: true });
  expect(await domains.reconcileDomains(fresh)).toMatchObject({ restored: ['keptretry.com'] });
  expect(await platform.platform.hosting.listDomains(fresh.projectId!)).toContain('keptretry.com');
});

test('removing a kept address moves the site back to its free address', async () => {
  const show = { ...showFor('keptremove', { state: 'active', subscriptionId: 'sub_1' }), published: settings, projectId: 'prj_keptremove' };
  await store.saveShow(show);
  await store.addDomain('keptremove', 'keptremove.com', { state: 'awaiting_dns', records: [], kept: true });
  const before = fakeDeployments().filter((d) => d.target === 'production').length;
  expect(await domains.removeDomain(show, 'keptremove.com')).toEqual({ ok: true, value: null });
  expect(fakeDeployments().filter((d) => d.target === 'production').length).toBe(before + 1);
});

test('a resumed connect refused late lets Vercel go of what it attached', async () => {
  const show = { ...showFor('lateresume', { state: 'active', subscriptionId: 'sub_1' }), published: settings };
  await store.saveShow(show);
  await store.addDomain('lateresume', 'lateresume.com', { state: 'awaiting_dns', records: [], attaching: true });
  const real = platform.platform.hosting.ensureProject;
  const setup = vi.spyOn(platform.platform.hosting, 'ensureProject').mockImplementation(async (slug, mayDeploy) => {
    await store.changePlan('lateresume', () => ({ state: 'canceled', subscriptionId: 'sub_1' }));
    return real(slug, mayDeploy);
  });
  const detach = vi.spyOn(platform.platform.hosting, 'removeDomain');
  expect(await connect(show, 'lateresume.com')).toMatchObject({ ok: false, status: 402 });
  expect(detach).toHaveBeenCalledWith(expect.any(String), 'lateresume.com');
  expect(await store.getDomain('lateresume.com')).toBeUndefined();
  setup.mockRestore();
  detach.mockRestore();
});

test('a stray record is named while DNS is wrong', async () => {
  const show = showFor('stray', { state: 'trial' });
  await store.saveShow(show);
  const connected = await connect(show, 'strayshow.com');
  expect(connected.ok && connected.value.status.title).toBe(
    'Found an old record pointing elsewhere — remove it'
  );
});

// The fingerprint of feedXml, which every build here reads.
const READ = parseFeed(feedXml, '').fingerprint;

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

test('a rebuild that keeps failing is tried less often, a new episode at once, and the owner is told once', async () => {
  const { deploy, refreshDeployment } = await import('../src/server/publish');
  const { fetchFeed } = await import('../src/server/feed');
  const show = showFor('failing', { state: 'active', subscriptionId: 'sub_1' });
  await store.saveShow(show);
  const status = vi.spyOn(platform.platform.hosting, 'deploymentStatus');
  const production = vi.spyOn(platform.platform.hosting, 'productionDeployment').mockResolvedValue(null);
  const mail = vi.spyOn(platform.platform.mailer, 'sendRebuildFailing');
  const HOUR = 60 * 60_000;
  const start = Date.parse('2027-01-01T00:00:00Z');
  vi.useFakeTimers({ toFake: ['Date'], now: start });
  try {
    status.mockResolvedValueOnce({ state: 'ready', url: 'https://failing.example' });
    const growing = { ...settings, rssFeed: growingFeed };
    await refreshDeployment((await deploy(show, growing)).id);

    /** One hourly pass: settles the last build as failed, then checks the feed. */
    const pass = async (hour: number) => {
      // The cron doesn't run on the second.
      vi.setSystemTime(start + hour * HOUR + (hour % 2) * 90_000);
      const building = (await store.deploymentsOf('failing')).find((d) => d.state === 'building');
      status.mockResolvedValue({ state: 'error', message: 'exit code 1' });
      if (building) await refreshDeployment(building.id);
      return Boolean(await hourly('failing', (await fetchFeed(growingFeed)).fingerprint));
    };

    const passes = async (from: number, to: number) => {
      const built: number[] = [];
      for (let hour = from; hour <= to; hour++) if (await pass(hour)) built.push(hour);
      return built;
    };

    episodes = 2;
    expect(await passes(1, 60)).toEqual([1, 2, 4, 8, 16, 32, 56]);
    expect(mail).toHaveBeenCalledTimes(1);
    expect(mail).toHaveBeenCalledWith('ada@example.com', expect.objectContaining({ show: 'Fixture' }));

    // A new episode doesn't wait, starts the waits over, and is no new failure to write about.
    episodes = 3;
    expect(await passes(61, 70)).toEqual([61, 62, 64, 68]);
    expect(mail).toHaveBeenCalledTimes(1);

    // A build that works ends the streak: the next failures start over, and are told.
    episodes = 4;
    expect(await pass(71)).toBe(true);
    status.mockResolvedValue({ state: 'ready', url: 'https://failing.example' });
    await refreshDeployment((await store.deploymentsOf('failing')).find((d) => d.state === 'building')!.id);
    expect((await store.getShow('failing'))!.feed.fingerprint).toMatch(/^ep-4:4:/);
    production.mockImplementation(async () => {
      const ready = (await store.deploymentsOf('failing')).find((d) => d.state === 'ready');
      return ready ? { id: ready.id, state: 'ready' } : null;
    });
    expect(await passes(72, 74)).toEqual([]);
    episodes = 5;
    expect(await passes(75, 79)).toEqual([75, 76, 78]);
    expect(mail).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
    for (const spy of [status, production, mail]) spy.mockRestore();
  }
}, 30_000);

test('visit counting is turned on before a live build that counts, and the build goes out even if it can’t be', async () => {
  const { deploy } = await import('../src/server/publish');
  const { hosting } = platform.platform;
  const show = showFor('counted', { state: 'active', subscriptionId: 'sub_1' });
  await store.saveShow(show);
  const count = vi.spyOn(hosting, 'countVisits');
  const send = vi.spyOn(hosting, 'deploy');
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    await deploy(show, { ...settings, analytics: false });
    expect(count).not.toHaveBeenCalled();
    count.mockRejectedValueOnce(new Error('Vercel hiccup'));
    await deploy(show, { ...settings, analytics: true });
    expect(count).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledTimes(2);
    expect(count.mock.invocationCallOrder[0]).toBeLessThan(send.mock.invocationCallOrder[1]);
    expect(log).toHaveBeenCalledOnce();
  } finally {
    for (const spy of [count, send, log]) spy.mockRestore();
  }
});

test('an owner told that builds fail is told again once the site has gone offline and can’t come back', async () => {
  const { deploy, refreshDeployment, takeOffline } = await import('../src/server/publish');
  const show = showFor('toldtwice', { state: 'active', subscriptionId: 'sub_1' });
  await store.saveShow(show);
  const status = vi.spyOn(platform.platform.hosting, 'deploymentStatus');
  const mail = vi.spyOn(platform.platform.mailer, 'sendRebuildFailing');
  const settle = async (result: Awaited<ReturnType<typeof platform.platform.hosting.deploymentStatus>>) => {
    status.mockResolvedValue(result);
    await refreshDeployment((await store.deploymentsOf('toldtwice')).find((d) => d.state === 'building')!.id);
  };
  const ready = { state: 'ready', url: 'https://toldtwice.example' } as const;
  const production = serves(latestProduction('toldtwice'));
  const start = Date.parse('2027-03-01T00:00:00Z');
  vi.useFakeTimers({ toFake: ['Date'], now: start });
  /** An hourly pass, whose build, if it sends one, fails. */
  const pass = async (hour: number) => {
    vi.setSystemTime(start + hour * 60 * 60_000);
    if (await hourly('toldtwice', READ)) await settle({ state: 'error', message: 'exit code 1' });
  };
  try {
    await deploy(show, settings);
    await settle(ready);
    // The feed has had a new episode since.
    await store.updateShow('toldtwice', { feed: { ...show.feed, fingerprint: 'before the new episode' } });
    for (const hour of [1, 2, 3]) await pass(hour);
    expect(mail).toHaveBeenCalledTimes(1);
    expect(mail).toHaveBeenLastCalledWith('ada@example.com', expect.objectContaining({ offline: false }));

    vi.setSystemTime(Date.now() + 60_000);
    await store.changePlan('toldtwice', () => ({ state: 'canceled', subscriptionId: 'sub_1' }));
    await takeOffline('toldtwice');
    await settle(ready);
    await store.changePlan('toldtwice', () => ({ state: 'active', subscriptionId: 'sub_2' }));
    for (const hour of [4, 5, 6, 7]) await pass(hour);
    expect(mail).toHaveBeenCalledTimes(2);
    expect(mail).toHaveBeenLastCalledWith('ada@example.com', expect.objectContaining({ offline: true }));
  } finally {
    vi.useRealTimers();
    for (const spy of [status, production, mail]) spy.mockRestore();
  }
});

test('a Publish that fails neither starts a failing rebuild’s waits over nor has the owner told again', async () => {
  const { deploy, refreshDeployment } = await import('../src/server/publish');
  const show = showFor('streak', { state: 'active', subscriptionId: 'sub_1' });
  await store.saveShow(show);
  const status = vi.spyOn(platform.platform.hosting, 'deploymentStatus');
  const mail = vi.spyOn(platform.platform.mailer, 'sendRebuildFailing');
  const production = serves(latestProduction('streak'));
  const start = Date.parse('2027-04-01T00:00:00Z');
  vi.useFakeTimers({ toFake: ['Date'], now: start });
  const failed = { state: 'error', message: 'exit code 1' } as const;
  /** The hours at which a pass sent a build, which fails. */
  const passes = async (from: number, to: number) => {
    const built: number[] = [];
    for (let hour = from; hour <= to; hour++) {
      vi.setSystemTime(start + hour * 60 * 60_000);
      const sent = await hourly('streak', READ);
      if (!sent) continue;
      built.push(hour);
      status.mockResolvedValue(failed);
      await refreshDeployment(sent.id);
    }
    return built;
  };
  try {
    status.mockResolvedValue({ state: 'ready', url: 'https://streak.example' });
    await refreshDeployment((await deploy(show, settings)).id);
    // An episode has come out since.
    const { feed } = (await store.getShow('streak'))!;
    await store.updateShow('streak', { feed: { ...feed, fingerprint: 'before' } });
    expect(await passes(1, 3)).toEqual([1, 2]);
    status.mockResolvedValue(failed);
    await refreshDeployment((await deploy((await store.getShow('streak'))!, { ...settings, blurb: 'new' })).id);
    // Two hours after the second failure, then four after the third.
    expect(await passes(4, 10)).toEqual([4, 8]);
    expect(mail).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
    for (const spy of [status, production, mail]) spy.mockRestore();
  }
});

test('a site that is offline though paid for is rebuilt on every pass, and the email says it is offline', async () => {
  const { deploy, refreshDeployment, takeOffline } = await import('../src/server/publish');
  const show = showFor('paidagain', { state: 'active', subscriptionId: 'sub_1' });
  await store.saveShow(show);
  const status = vi.spyOn(platform.platform.hosting, 'deploymentStatus');
  const mail = vi.spyOn(platform.platform.mailer, 'sendRebuildFailing');
  const rows = () => store.deploymentsOf('paidagain');
  const settle = async (result: Awaited<ReturnType<typeof platform.platform.hosting.deploymentStatus>>) => {
    status.mockResolvedValue(result);
    await refreshDeployment((await rows()).find((d) => d.state === 'building')!.id);
  };
  const ready = { state: 'ready', url: 'https://paidagain.example' } as const;
  const production = serves(latestProduction('paidagain'));
  const start = Date.parse('2027-02-01T00:00:00Z');
  vi.useFakeTimers({ toFake: ['Date'], now: start });
  try {
    await deploy(show, settings);
    await settle(ready);
    vi.setSystemTime(start + 60_000);
    await store.changePlan('paidagain', () => ({ state: 'canceled', subscriptionId: 'sub_1' }));
    await takeOffline('paidagain');
    await settle(ready);
    await store.changePlan('paidagain', () => ({ state: 'active', subscriptionId: 'sub_2' }));

    for (let hour = 1; hour <= 6; hour++) {
      vi.setSystemTime(start + hour * 60 * 60_000);
      // Vercel may name the failed build as production's target; the offline page is still what visitors get.
      if (hour === 4) production.mockImplementation(async () => ({ id: (await rows())[0].id, state: 'failed' }));
      expect(await hourly('paidagain', READ), `hour ${hour}`).toMatchObject({ state: 'building' });
      await settle({ state: 'error', message: 'exit code 1' });
    }
    expect(mail).toHaveBeenCalledTimes(1);
    expect(mail).toHaveBeenCalledWith('ada@example.com', expect.objectContaining({ offline: true }));
  } finally {
    vi.useRealTimers();
    for (const spy of [status, production, mail]) spy.mockRestore();
  }
});

test('the fake mailer, like Resend, delivers a notice once', async () => {
  const { fakeMailer, NOTICES_FILE } = await import('../src/server/platform/fake/mailer');
  const notice = { show: 'Fixture', offline: false, settingsUrl: 'https://starpod.studio/app/fixture' };
  for (const id of ['once', 'once', 'other']) await fakeMailer.sendRebuildFailing('ada@example.com', { id, ...notice });
  const notices = JSON.parse(readFileSync(NOTICES_FILE, 'utf8')) as { id: string }[];
  expect(notices.map((n) => n.id).filter((id) => /once|other/.test(id))).toEqual(['once', 'other']);
});

/** A published show whose builds fail from now on, and its hourly passes. */
async function failingShow(id: string) {
  const { deploy, refreshDeployment } = await import('../src/server/publish');
  const { hosting, mailer } = platform.platform;
  await store.saveShow(showFor(id, { state: 'active', subscriptionId: 'sub_1' }));
  const ready = { state: 'ready', url: `https://${id}.example` } as const;
  const failed = { state: 'error', message: 'exit code 1' } as const;
  const status = vi.spyOn(hosting, 'deploymentStatus').mockResolvedValue(ready);
  const mail = vi.spyOn(mailer, 'sendRebuildFailing');
  const start = Date.parse('2027-06-01T00:00:00Z');
  vi.useFakeTimers({ toFake: ['Date'], now: start });
  /** What visitors get: the published build, until a test says otherwise. */
  const visitors = { get: (await deploy((await store.getShow(id))!, settings)).id };
  await refreshDeployment(visitors.get);
  // An episode has come out since.
  await store.updateShow(id, { feed: { ...(await store.getShow(id))!.feed, fingerprint: 'before' } });
  const production = serves(async () => visitors.get);
  status.mockImplementation(async (build) => (build === visitors.get ? ready : failed));
  return {
    status,
    mail,
    visitors,
    failed,
    /** The hours at which a pass sent a build. Each first settles what is still building. */
    async passes(from: number, to: number) {
      const built: number[] = [];
      for (let hour = from; hour <= to; hour++) {
        vi.setSystemTime(start + hour * 60 * 60_000);
        for (const d of await store.deploymentsOf(id)) if (d.state === 'building') await refreshDeployment(d.id);
        if (await hourly(id, READ)) built.push(hour);
      }
      return built;
    },
    done() {
      vi.useRealTimers();
      for (const spy of [status, mail, production]) spy.mockRestore();
    }
  };
}

test('a takedown whose answer was lost still counts: the site paid for again is rebuilt on every pass, and its owner told that it is offline', async () => {
  const { takeOffline } = await import('../src/server/publish');
  const { mail, visitors, passes, done } = await failingShow('losttakedown');
  const { hosting } = platform.platform;
  const real = hosting.takeOffline.bind(hosting);
  const takedown = vi.spyOn(hosting, 'takeOffline').mockImplementationOnce(async (...args) => {
    visitors.get = (await real(...args)).id;
    throw new Error('socket hang up');
  });
  try {
    await passes(1, 3);
    expect(mail).toHaveBeenCalledTimes(1);
    expect(mail).toHaveBeenLastCalledWith('ada@example.com', expect.objectContaining({ offline: false }));

    await store.changePlan('losttakedown', () => ({ state: 'canceled', subscriptionId: 'sub_1' }));
    await expect(takeOffline('losttakedown')).rejects.toThrow('socket hang up');
    await store.changePlan('losttakedown', () => ({ state: 'active', subscriptionId: 'sub_2' }));
    expect(await passes(4, 9)).toEqual([4, 5, 6, 7, 8, 9]);
    expect(mail).toHaveBeenCalledTimes(2);
    expect(mail).toHaveBeenLastCalledWith('ada@example.com', expect.objectContaining({ offline: true }));
  } finally {
    takedown.mockRestore();
    done();
  }
});

test('a check of a build that answers after its owner was told doesn’t have them told again', async () => {
  const { refreshDeployment } = await import('../src/server/publish');
  const { status, mail, failed, passes, done } = await failingShow('latecheck');
  try {
    expect(await passes(1, 2)).toEqual([1, 2]);
    // Two look at the second build at once, and one hears from the host much later.
    const second = (await store.deploymentsOf('latecheck')).find((d) => d.state === 'building')!;
    let answer = () => {};
    status.mockClear();
    status.mockImplementationOnce(() => new Promise((resolve) => (answer = () => resolve(failed))));
    const late = refreshDeployment(second.id);
    await vi.waitFor(() => expect(status).toHaveBeenCalledTimes(1));
    await passes(3, 3);
    expect(mail).toHaveBeenCalledTimes(1);
    answer();
    await late;
    expect(await passes(4, 24)).toEqual([4, 8, 16]);
    expect(mail).toHaveBeenCalledTimes(1);
  } finally {
    done();
  }
});

test('a notice sent but not noted is the same notice when a later build fails, so it arrives once', async () => {
  const { NOTICES_FILE } = await import('../src/server/platform/fake/mailer');
  const { db } = await import('../src/server/db');
  const { mail, passes, done } = await failingShow('unnoted');
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    await db.run(`create trigger unnoted before update of publication on show
      when json_extract(new.publication, '$.told') is not null begin select raise(abort, 'disk full'); end`);
    expect(await passes(1, 4)).toEqual([1, 2, 4]);
    await db.run('drop trigger unnoted');
    expect(await passes(5, 20)).toEqual([8, 16]);
    const arrived = (JSON.parse(readFileSync(NOTICES_FILE, 'utf8')) as { settingsUrl: string }[]).filter((n) => n.settingsUrl.endsWith('/app/unnoted'));
    expect(arrived).toHaveLength(1);
    // At hours 3 and 4, not noted, and at 5, noted.
    expect(mail).toHaveBeenCalledTimes(3);
  } finally {
    error.mockRestore();
    done();
  }
});

test('an email that Resend never answers holds up no rebuild', async () => {
  const { redeployIfStale, refreshDeployment } = await import('../src/server/publish');
  const { mail, passes, done } = await failingShow('slowmail');
  mail.mockImplementation(() => new Promise(() => {}));
  try {
    expect(await passes(1, 2)).toEqual([1, 2]);
    for (const d of await store.deploymentsOf('slowmail')) if (d.state === 'building') await refreshDeployment(d.id);
    expect(await redeployIfStale('slowmail', 'an even newer episode')).toMatchObject({ state: 'building' });
    await vi.waitFor(() => expect(mail).toHaveBeenCalledTimes(1));
  } finally {
    left.length = 0;
    done();
  }
});

test('a rebuild asked for while the owner is being told doesn’t have them told twice', async () => {
  const { deploy, refreshDeployment } = await import('../src/server/publish');
  const { syncAfterBilling } = await import('../src/server/billing');
  const show = showFor('telling', { state: 'active', subscriptionId: 'sub_1' });
  await store.saveShow(show);
  const status = vi.spyOn(platform.platform.hosting, 'deploymentStatus');
  // Its last build failed, so a billing event has it built again.
  const production = vi
    .spyOn(platform.platform.hosting, 'productionDeployment')
    .mockImplementation(async () => ({ id: (await store.deploymentsOf('telling'))[0].id, state: 'failed' }));
  const mail = vi.spyOn(platform.platform.mailer, 'sendRebuildFailing').mockImplementation(() => syncAfterBilling('telling'));
  const start = Date.parse('2027-05-01T00:00:00Z');
  vi.useFakeTimers({ toFake: ['Date'], now: start });
  try {
    status.mockResolvedValueOnce({ state: 'ready', url: 'https://telling.example' });
    await refreshDeployment((await deploy(show, settings)).id);
    status.mockResolvedValue({ state: 'error', message: 'exit code 1' });
    for (let hour = 1; hour <= 12; hour++) {
      vi.setSystemTime(start + hour * 60 * 60_000);
      await hourly('telling', 'a newer episode');
      for (const d of await store.deploymentsOf('telling')) if (d.state === 'building') await refreshDeployment(d.id);
    }
    expect(mail).toHaveBeenCalledTimes(1);
  } finally {
    vi.useRealTimers();
    for (const spy of [status, production, mail]) spy.mockRestore();
  }
});

test('settings are published once their build is ready, and an older build never overwrites a newer one', async () => {
  const { deploy, refreshDeployment } = await import('../src/server/publish');
  const show = { ...showFor('ordered', { state: 'active', subscriptionId: 'sub_1' }), published: null };
  await store.saveShow(show);
  const first = await deploy(show, { ...settings, blurb: 'first' });
  const second = await deploy(show, { ...settings, blurb: 'second' });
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
  await refreshDeployment((await deploy(show, { ...settings, blurb: 'old' })).id);
  const held = (await store.getShow('overtaken'))!;

  // The owner publishes while a rebuild still holds the old publication.
  await refreshDeployment((await deploy(held, { ...settings, blurb: 'new' })).id);
  expect(await rebuildPublished(held)).toBeNull();
  expect((await store.getShow('overtaken'))!.published?.blurb).toBe('new');

  // A rebuild of what is published now goes out, and keeps it published.
  const current = (await store.getShow('overtaken'))!;
  await refreshDeployment((await rebuildPublished(current))!.id);
  expect((await store.getShow('overtaken'))!.published?.blurb).toBe('new');
  status.mockRestore();
});

/** Settles the show's builds as ready. */
const refreshAll = async (showId: string, status: { mockResolvedValue: (value: { state: 'ready'; url: string }) => unknown }) => {
  const { refreshDeployment } = await import('../src/server/publish');
  status.mockResolvedValue({ state: 'ready', url: 'https://updating.example' });
  for (const d of await store.deploymentsOf(showId)) if (d.state === 'building') await refreshDeployment(d.id);
};

test('Update from feed builds the published settings from the feed as it is now, one at a time', async () => {
  const { deploy, refreshDeployment } = await import('../src/server/publish');
  const { readEpisodes } = await import('../src/server/feed');
  const { POST } = await import('../src/pages/api/shows/[id]/update');
  const update = (id: string, user = 'u1') =>
    POST({ params: { id }, locals: { signedIn: { user: { id: user, email: `${user}@example.com` } } } } as never) as Promise<Response>;
  const show = { ...showFor('updating', { state: 'active', subscriptionId: 'sub_1' }), published: null };
  await store.saveShow(show);
  expect((await update('updating')).status).toBe(409);
  const status = vi.spyOn(platform.platform.hosting, 'deploymentStatus').mockResolvedValue({ state: 'ready', url: 'https://updating.example' });
  await refreshDeployment((await deploy(show, { ...settings, rssFeed: growingFeed })).id);
  await store.saveDraft('updating', 'u1', { ...settings, blurb: 'not published' });

  // Read when the settings page opened, just before the feed changed.
  await readEpisodes(growingFeed);
  episodes++;
  const response = await update('updating');
  expect(response.status).toBe(202);
  expect(await response.json()).toMatchObject({
    target: 'production',
    publishes: { settings: { blurb: 'b' }, fingerprint: expect.stringMatching(`^ep-${episodes}:${episodes}:`) }
  });
  status.mockResolvedValue({ state: 'building' });
  expect((await update('updating')).status).toBe(429);

  // A Publish that finished with nobody watching is what the update builds.
  await refreshAll('updating', status);
  await deploy((await store.getShow('updating'))!, { ...settings, blurb: 'newer', rssFeed: growingFeed });
  status.mockResolvedValue({ state: 'ready', url: 'https://updating.example' });
  const newer = await update('updating');
  expect(newer.status).toBe(202);
  expect(await newer.json()).toMatchObject({ publishes: { settings: { blurb: 'newer' } } });

  // The feed's address answers with a web page: said in words, and nothing is built.
  await refreshAll('updating', status);
  const before = (await store.deploymentsOf('updating')).length;
  growingPage = '<html><body>Moved</body></html>';
  const refused = await update('updating');
  growingPage = undefined;
  expect(refused.status).toBe(422);
  expect((await refused.json()).error).toContain('That is a web page, not a feed.');
  expect(await store.deploymentsOf('updating')).toHaveLength(before);

  // The tenth build of the day lands while an update reads the feed.
  while ((await store.deploymentsOf('updating')).length < 9) {
    await deploy((await store.getShow('updating'))!, { ...settings, rssFeed: growingFeed });
    await refreshAll('updating', status);
  }
  onGrowingRead = async () => {
    onGrowingRead = undefined;
    await store.saveDeployment('updating', { state: 'ready', id: 'tenth', target: 'production', url: 'https://updating.example' });
  };
  expect((await update('updating')).status).toBe(429);
  expect(await store.deploymentsOf('updating')).toHaveLength(10);

  expect((await update('updating', 'u2')).status).toBe(404);
  await store.saveShow(showFor('lapsed-update', { state: 'canceled', subscriptionId: 'sub_1' }));
  expect((await update('lapsed-update')).status).toBe(402);
  status.mockRestore();
});

test('a rebuild yields while a Publish is being submitted, and a Publish waits its turn', async () => {
  const { deploy, rebuildPublished } = await import('../src/server/publish');
  // Published, so its project exists.
  const show = { ...showFor('locked', { state: 'active', subscriptionId: 'sub_1' }), projectId: 'prj_locked' };
  await store.saveShow(show);
  // A Publish holds the lock: submitted to the host, its row not yet saved.
  expect(await store.takeLock('submit', 'locked', 'publish')).toBe(true);
  expect(await rebuildPublished(show)).toBeNull();
  expect(await store.deploymentsOf('locked')).toEqual([]);

  setTimeout(() => void store.releaseLock('submit', 'locked', 'publish'), 700);
  const waited = await deploy(show, settings);
  expect(waited).toMatchObject({ target: 'production', state: 'building' });
  // Released after use: the next one goes straight out.
  expect(await store.takeLock('submit', 'locked', 'next')).toBe(true);
  await store.releaseLock('submit', 'locked', 'next');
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
    publishes: { seq: 99, build: 99, settings, siteUrl: 'https://unrecorded.starpod.studio', fingerprint: READ }
  });
  const fresh = pending(new Date());
  await store.saveDeployment('unrecorded', fresh);
  expect(await rebuildPublished(show)).toBeNull();
  expect(await refreshDeployment(fresh.id)).toMatchObject({ state: 'building' });

  const stale = pending(new Date(Date.now() - 11 * 60_000));
  await store.saveDeployment('unrecorded', stale);
  expect(await refreshDeployment(stale.id)).toMatchObject({ state: 'error' });
});

test('a Publish the host refuses holds off rebuilds, not the next Publish, and counts once the plan ends', async () => {
  const { deploy } = await import('../src/server/publish');
  const show = { ...showFor('refused', { state: 'active', subscriptionId: 'sub_1' }), published: null };
  await store.saveShow(show);
  const submit = vi.spyOn(platform.platform.hosting, 'deploy').mockRejectedValueOnce(new Error('Vercel is down'));
  await expect(deploy(show, settings)).rejects.toThrow('Vercel is down');
  submit.mockRestore();
  // Vercel may still build it: pending, until it ages into a failure.
  expect(await store.deploymentsOf('refused')).toMatchObject([{ state: 'building', target: 'production' }]);
  // The owner's retry goes ahead.
  expect(await deploy(show, settings)).toMatchObject({ state: 'building' });
  // Vercel may have built it with the answer lost: a lapsed show gains no new domain.
  const lapsed = { ...show, plan: { state: 'canceled' as const, subscriptionId: 'sub_1' } };
  await store.changePlan('refused', () => lapsed.plan);
  expect(await connect(lapsed, 'refused.com')).toMatchObject({ ok: false, status: 402 });
});

test('builds nobody watched are settled by the sweep', async () => {
  const { deploy, refreshBuildingDeployments } = await import('../src/server/publish');
  const show = { ...showFor('unwatched', { state: 'active', subscriptionId: 'sub_1' }), published: null };
  await store.saveShow(show);
  const deployment = await deploy(show, { ...settings, blurb: 'unwatched' });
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
  await refreshDeployment((await deploy(show, settings)).id);
  expect(await redeployIfStale('moved', READ)).toBeNull();

  // The domain went live but its rebuild never happened.
  await store.addDomain('moved', 'movedshow.com', { state: 'live' });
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
  await deploy(show, settings);
  const lapsed = { ...show, plan: { state: 'canceled' as const, subscriptionId: 'sub_1' } };
  await store.changePlan('pending', () => lapsed.plan);
  expect(await connect(lapsed, 'pendingshow.com')).toMatchObject({ ok: false, status: 402 });
});

test('a site whose plan ended connects no new domain', async () => {
  const show = showFor('lapsed', { state: 'canceled', subscriptionId: 'sub_1' });
  await store.saveShow(show);
  expect(await connect(show, 'lapsedshow.com')).toMatchObject({ ok: false, status: 402 });
  expect(await store.getDomain('lapsedshow.com')).toBeUndefined();
});

test('a production build is refused if the plan ends while it is prepared', async () => {
  const { deploy, CannotGoLive } = await import('../src/server/publish');
  const show = showFor('canceling', { state: 'active', subscriptionId: 'sub_1' });
  await store.saveShow(show);
  await expect(deploy(show, { ...settings, rssFeed: cancelFeed })).rejects.toBeInstanceOf(CannotGoLive);
});

// What Vercel reports production serves: here, the given deployment, built.
const serves = (id: () => Promise<string | undefined>) =>
  vi.spyOn(platform.platform.hosting, 'productionDeployment').mockImplementation(async () => {
    const current = await id();
    return current ? { id: current, state: 'ready' as const } : null;
  });
const latestProduction = (showId: string) => async () =>
  (await store.deploymentsOf(showId)).find((d) => d.target === 'production' && d.state === 'ready')?.id;

test('a site whose plan ends goes offline, keeps what it published, and comes back on subscribing again', async () => {
  const { deploy, redeployIfStale, refreshDeployment } = await import('../src/server/publish');
  const { handleBillingEvent, syncAfterBilling } = await import('../src/server/billing');
  const deliver = async (event: BillingEvent) => {
    await handleBillingEvent(event);
    await syncAfterBilling(event.showId);
  };
  const show = showFor('lapsing', { state: 'active', subscriptionId: 'sub_1' });
  await store.saveShow(show);
  const status = vi.spyOn(platform.platform.hosting, 'deploymentStatus');
  status.mockResolvedValue({ state: 'ready', url: 'https://lapsing.example' });
  const production = serves(latestProduction('lapsing'));
  await refreshDeployment((await deploy(show, { ...settings, blurb: 'mine' })).id);
  const offline = vi.spyOn(platform.platform.hosting, 'takeOffline');

  const ended = { showId: 'lapsing', subscriptionId: 'sub_1', changes: [{ type: 'ended', subscriptionId: 'sub_1' }] } satisfies BillingEvent;
  await deliver(ended);
  // Sent once: not again while it builds, nor once production serves it.
  await deliver(ended);
  const sent = (await store.deploymentsOf('lapsing')).find((d) => d.offline)!;
  await refreshDeployment(sent.id);
  await deliver(ended);
  expect(offline).toHaveBeenCalledTimes(1);
  expect((await store.getShow('lapsing'))!.published?.blurb).toBe('mine');

  await deliver({ showId: 'lapsing', subscriptionId: 'sub_2', changes: [{ type: 'subscribed', subscriptionId: 'sub_2', at: 1 }] });
  const rebuilt = (await store.deploymentsOf('lapsing')).find((d) => d.state === 'building')!;
  expect(rebuilt).toMatchObject({ target: 'production', publishes: { settings: { blurb: 'mine' } } });
  await refreshDeployment(rebuilt.id);
  // Production serves the published build again: nothing left to bring back.
  expect(await redeployIfStale('lapsing', (await store.getShow('lapsing'))!.feed.fingerprint)).toBeNull();
  for (const spy of [offline, status, production]) spy.mockRestore();
});

test('publishing on a paused plan says to resume it, and sells no second subscription', async () => {
  const { POST } = await import('../src/pages/api/shows/[id]/publish');
  const show = showFor('pausedpublish', { state: 'paused', subscriptionId: 'sub_1' });
  await store.saveShow(show);
  const checkout = vi.spyOn(platform.platform.billing, 'checkoutSubscription');
  const response = await POST({
    params: { id: show.id },
    request: new Request('https://starpod.studio/api', { method: 'POST', body: JSON.stringify(settings) }),
    locals: { signedIn: { user: { id: 'u1', email: 'ada@example.com' } } },
    url: new URL('https://starpod.studio/api')
  } as unknown as Parameters<typeof POST>[0]);
  expect(response.status).toBe(409);
  expect((await response.json()).error).toContain('paused');
  expect(checkout).not.toHaveBeenCalled();
  checkout.mockRestore();
});

test('a paused show connects no new domain, and is told to resume, not to buy again', async () => {
  const show = showFor('pauseddomain', { state: 'paused', subscriptionId: 'sub_1' });
  await store.saveShow(show);
  expect(await connect(show, 'paused-show.com')).toMatchObject({
    ok: false,
    message: 'Resume Standard to connect a domain to your site.'
  });
});

test('an offline page waits for production to settle, and is sent again until production serves it', async () => {
  const { deploy, refreshDeployment, takeOffline } = await import('../src/server/publish');
  const show = showFor('settling', { state: 'active', subscriptionId: 'sub_1' });
  await store.saveShow(show);
  const status = vi.spyOn(platform.platform.hosting, 'deploymentStatus');
  status.mockResolvedValue({ state: 'ready', url: 'https://settling.example' });
  const site = (await deploy(show, settings)).id;
  await refreshDeployment(site);
  let current: string | undefined = site;
  const production = serves(async () => current);
  const building = await deploy(show, settings);
  await store.changePlan('settling', () => ({ state: 'canceled', subscriptionId: 'sub_1' }));
  expect(await takeOffline('settling')).toBeNull();

  await refreshDeployment(building.id);
  current = building.id;
  const first = (await takeOffline('settling'))!;
  expect(first).toMatchObject({ target: 'production', offline: true });
  // It failed: production still serves the site.
  status.mockResolvedValueOnce({ state: 'error', message: 'Build failed' });
  await refreshDeployment(first.id);
  const second = (await takeOffline('settling'))!;
  expect(second.id).not.toBe(first.id);
  await refreshDeployment(second.id);
  current = second.id;
  expect(await takeOffline('settling')).toBeNull();
  for (const spy of [status, production]) spy.mockRestore();
});

test('a site that may go live is rebuilt when production serves a deployment Studio never recorded', async () => {
  const { deploy, refreshDeployment, syncWithPlan } = await import('../src/server/publish');
  const show = showFor('lostresponse', { state: 'active', subscriptionId: 'sub_1' });
  await store.saveShow(show);
  const status = vi.spyOn(platform.platform.hosting, 'deploymentStatus');
  status.mockResolvedValue({ state: 'ready', url: 'https://lost.example' });
  await refreshDeployment((await deploy(show, settings)).id);
  // Promoted by hand, say.
  const production = serves(async () => 'dpl_untracked');
  await syncWithPlan('lostresponse');
  expect((await store.deploymentsOf('lostresponse')).filter((d) => d.state === 'building')).toHaveLength(1);
  for (const spy of [status, production]) spy.mockRestore();
});

test('a domain that never verifies is released after a week', async () => {
  const show = showFor('squat', { state: 'trial' });
  await store.saveShow(show);
  expect(await connect(show, 'squatted.com')).toMatchObject({ ok: true });
  const fresh = (await store.getShow('squat'))!;
  expect(await domains.reconcileDomains(fresh)).toMatchObject({ released: [] });

  const now = Date.now();
  const later = vi.spyOn(Date, 'now').mockReturnValue(now + domains.UNVERIFIED_MS + 60_000);
  expect(await domains.reconcileDomains(fresh)).toMatchObject({ released: ['squatted.com'] });
  later.mockRestore();
  const left = await platform.platform.hosting.listDomains(fresh.projectId!);
  expect(left).not.toContain('squatted.com');
  expect(left).not.toContain('www.squatted.com');
  expect(await store.getDomain('squatted.com')).toBeUndefined();
  const other = showFor('claimant', { state: 'trial' });
  await store.saveShow(other);
  expect(await connect(other, 'squatted.com')).toMatchObject({ ok: true });
});

test('the weekly release asks Vercel nothing for a lapsed site, or for a binding already gone', async () => {
  const lapsed = showFor('lapsedsquat', { state: 'active', subscriptionId: 'sub_1' });
  await store.saveShow(lapsed);
  expect(await connect(lapsed, 'lapsedsquat.com')).toMatchObject({ ok: true });
  await store.changePlan('lapsedsquat', () => ({ state: 'canceled', subscriptionId: 'sub_1' }));
  const half = showFor('halfreleased', { state: 'trial' });
  await store.saveShow(half);
  expect(await connect(half, 'halfreleased.com')).toMatchObject({ ok: true });
  const halfShow = (await store.getShow('halfreleased'))!;
  // A release that detached the www twin and stopped before the apex.
  await platform.platform.hosting.removeDomain(halfShow.projectId!, 'www.halfreleased.com');

  const status = vi.spyOn(platform.platform.hosting, 'domainStatus');
  const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + domains.UNVERIFIED_MS + 60_000);
  expect(await domains.reconcileDomains((await store.getShow('lapsedsquat'))!)).toMatchObject({
    released: ['lapsedsquat.com'],
    removed: []
  });
  expect(await domains.reconcileDomains(halfShow)).toMatchObject({ released: ['halfreleased.com'] });
  later.mockRestore();
  expect(status).not.toHaveBeenCalled();
  status.mockRestore();
});

test('a lapsed site whose only build was never recorded still connects no new domain', async () => {
  const show = { ...showFor('unrecorded', { state: 'canceled', subscriptionId: 'sub_1' }), published: null };
  await store.saveShow(show);
  await store.saveDeployment('unrecorded', {
    state: 'error',
    id: 'pending:lost',
    target: 'production',
    message: 'This build was never recorded. Publish again.'
  });
  expect(await connect(show, 'unrecorded.com')).toMatchObject({ ok: false, status: 402 });
});

test('Remove takes off only the connection the owner confirmed', async () => {
  const show = showFor('reconnected', { state: 'trial' });
  await store.saveShow(show);
  const first = await connect(show, 'reconnected.com');
  if (!first.ok) throw new Error(first.message);
  const fresh = (await store.getShow('reconnected'))!;
  expect(await domains.removeDomain(fresh, 'reconnected.com')).toMatchObject({ ok: true });
  vi.useFakeTimers({ now: Date.now() + 1000, toFake: ['Date'] });
  expect(await connect(fresh, 'reconnected.com')).toMatchObject({ ok: true });
  vi.useRealTimers();
  // A confirmation still open from before.
  expect(await domains.removeDomain(fresh, 'reconnected.com', first.value.since)).toMatchObject({
    ok: false,
    status: 409
  });
  expect(await store.getDomain('reconnected.com')).toBeDefined();
});

test('a lapsed site whose first Publish was never recorded is still taken offline', async () => {
  const { projectOf, takeOffline } = await import('../src/server/publish');
  const show = { ...showFor('unrecordedfirst', { state: 'active', subscriptionId: 'sub_1' }), published: null };
  await store.saveShow(show);
  await projectOf(show);
  // Vercel built it; its ID never came back.
  await store.saveDeployment('unrecordedfirst', {
    state: 'error',
    id: 'pending:lostfirst',
    target: 'production',
    message: 'This build could not be started. Publish again.'
  });
  await store.changePlan('unrecordedfirst', () => ({ state: 'canceled', subscriptionId: 'sub_1' }));
  const production = vi
    .spyOn(platform.platform.hosting, 'productionDeployment')
    .mockResolvedValue({ id: 'dpl_lostfirst', state: 'ready' });
  expect(await takeOffline('unrecordedfirst')).toMatchObject({ target: 'production', offline: true });
  production.mockRestore();
  // A project that never sent production anything has nothing to take down.
  const never = { ...showFor('neversent', { state: 'canceled', subscriptionId: 'sub_1' }), published: null };
  await store.saveShow(never);
  await store.updateShow('neversent', { projectId: 'prj_never' });
  expect(await takeOffline('neversent')).toBeNull();
});

test('the fake host serves the later of two production builds submitted in the same millisecond', async () => {
  const now = vi.spyOn(Date, 'now').mockReturnValue(1_000);
  const { hosting } = platform.platform;
  await hosting.deploy('prj_tie', [], 'production');
  const second = await hosting.deploy('prj_tie', [], 'production');
  expect(await hosting.productionDeployment('prj_tie')).toMatchObject({ id: second.id });
  now.mockRestore();
});

test('a reservation whose project setup failed is still released after a week', async () => {
  const show = showFor('noproject', { state: 'trial' });
  await store.saveShow(show);
  // Connect reserved the name, then setting up the project failed.
  await store.addDomain('noproject', 'noproject.com', { state: 'awaiting_dns', records: [] });
  expect((await store.showsToReconcile()).map((s) => s.id)).toContain('noproject');
  expect(await domains.reconcileDomains(show)).toMatchObject({ released: [] });
  const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + domains.UNVERIFIED_MS + 60_000);
  expect(await domains.reconcileDomains(show)).toMatchObject({ released: ['noproject.com'] });
  later.mockRestore();
  expect(await store.getDomain('noproject.com')).toBeUndefined();
});

test('a Publish whose answer was lost is found on the host and published, not failed', async () => {
  const { deploy, refreshDeployment } = await import('../src/server/publish');
  const show = { ...showFor('lostanswer', { state: 'active', subscriptionId: 'sub_1' }), published: null };
  await store.saveShow(show);
  const { hosting } = platform.platform;
  const real = hosting.deploy.bind(hosting);
  // Vercel takes the build; its answer never comes back.
  const submit = vi.spyOn(hosting, 'deploy').mockImplementationOnce(async (...args) => {
    await real(...args);
    throw new Error('socket hang up');
  });
  await expect(deploy(show, { ...settings, blurb: 'kept' })).rejects.toThrow('socket hang up');
  submit.mockRestore();
  const [pending] = await store.deploymentsOf('lostanswer');
  expect(pending).toMatchObject({ state: 'building' });

  const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 3 * 60_000);
  const status = vi.spyOn(hosting, 'deploymentStatus').mockResolvedValue({ state: 'ready', url: 'https://lostanswer.example' });
  expect(await refreshDeployment(pending.id)).toMatchObject({ state: 'ready' });
  status.mockRestore();
  later.mockRestore();
  // Recorded under the host's ID, and its settings published.
  const [found] = await store.deploymentsOf('lostanswer');
  expect(found.id.startsWith('pending:')).toBe(false);
  expect((await store.getShow('lostanswer'))?.published?.blurb).toBe('kept');
});

test('a week-old domain whose DNS is right by then goes live in the weekly pass, and stays', async () => {
  const show = showFor('lateright', { state: 'trial' });
  await store.saveShow(show);
  expect(await connect(show, 'lateright.com')).toMatchObject({ ok: true });
  const fresh = (await store.getShow('lateright'))!;
  const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + domains.UNVERIFIED_MS + 60_000);
  // DNS right by now, though nobody's tab took it live.
  const status = vi.spyOn(platform.platform.hosting, 'domainStatus');
  status.mockResolvedValue({ verified: true, misconfigured: false, records: [] });
  expect(await domains.reconcileDomains(fresh)).toMatchObject({ released: [] });
  status.mockRestore();
  expect((await store.getDomain('lateright.com'))?.domain.state).toBe('live');
  // Live, so a later pass, whatever Vercel says now, doesn't release it.
  expect(await domains.reconcileDomains(fresh)).toMatchObject({ released: [] });
  later.mockRestore();
  expect(await store.getDomain('lateright.com')).toBeDefined();
});

test('a second rebuild of the same publication waits for the one already building', async () => {
  const { deploy, rebuildPublished, refreshDeployment } = await import('../src/server/publish');
  const show = showFor('replayed', { state: 'active', subscriptionId: 'sub_1' });
  await store.saveShow(show);
  const status = vi.spyOn(platform.platform.hosting, 'deploymentStatus');
  status.mockResolvedValue({ state: 'ready', url: 'https://replayed.example' });
  await refreshDeployment((await deploy(show, { ...settings, blurb: 'once' })).id);
  status.mockRestore();
  const published = (await store.getShow('replayed'))!;
  // A repeated webhook: the first rebuild is still building when the second comes.
  expect(await rebuildPublished(published)).toMatchObject({ state: 'building' });
  expect(await rebuildPublished(published)).toBeNull();
  expect((await store.deploymentsOf('replayed')).filter((d) => d.state === 'building')).toHaveLength(1);
});

test('a domain the weekly pass takes live moves the site even if the rest of the pass fails', async () => {
  const show = { ...showFor('lateandfail', { state: 'active', subscriptionId: 'sub_1' }), published: settings };
  await store.saveShow(show);
  expect(await connect(show, 'lateandfail.com')).toMatchObject({ ok: true });
  const fresh = (await store.getShow('lateandfail'))!;
  await platform.platform.hosting.addDomain(fresh.projectId!, 'stray-lateandfail.com');
  const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + domains.UNVERIFIED_MS + 60_000);
  const status = vi.spyOn(platform.platform.hosting, 'domainStatus');
  status.mockResolvedValue({ verified: true, misconfigured: false, records: [] });
  const strays = vi.spyOn(platform.platform.hosting, 'removeDomain').mockRejectedValue(new Error('Vercel hiccup'));
  const builds = fakeDeployments().length;
  await expect(domains.reconcileDomains(fresh)).rejects.toThrow('Vercel hiccup');
  strays.mockRestore();
  status.mockRestore();
  later.mockRestore();
  expect((await store.getDomain('lateandfail.com'))?.domain.state).toBe('live');
  expect(fakeDeployments().slice(builds)).toEqual([expect.objectContaining({ siteUrl: 'https://lateandfail.com' })]);
});

test('an offline page that failed on the host is sent again, not taken as offline', async () => {
  const { takeOffline } = await import('../src/server/publish');
  const show = { ...showFor('failedoffline', { state: 'active', subscriptionId: 'sub_1' }), published: settings };
  await store.saveShow(show);
  await store.updateShow('failedoffline', { projectId: 'prj_failedoffline' });
  await store.changePlan('failedoffline', () => ({ state: 'canceled', subscriptionId: 'sub_1' }));
  // Recorded as the offline page, settled as a failure.
  await store.saveDeployment('failedoffline', {
    state: 'ready',
    id: 'dpl_offline_failed',
    target: 'production',
    url: 'https://failedoffline.example',
    offline: true
  });
  const production = vi
    .spyOn(platform.platform.hosting, 'productionDeployment')
    .mockResolvedValue({ id: 'dpl_offline_failed', state: 'failed' });
  expect(await takeOffline('failedoffline')).toMatchObject({ target: 'production', offline: true });
  // Ready, the same page counts as offline, and nothing more is sent.
  production.mockResolvedValue({ id: 'dpl_offline_failed', state: 'ready' });
  const { id } = (await store.deploymentsOf('failedoffline')).find((d) => d.id !== 'dpl_offline_failed')!;
  await store.moveDeployment(id, 'building', {
    state: 'ready',
    id,
    target: 'production',
    url: 'https://failedoffline.example',
    offline: true
  });
  expect(await takeOffline('failedoffline')).toBeNull();
  production.mockRestore();
});

test('a renewal saved while the weekly pass lists domains keeps a week-old domain whose DNS is right', async () => {
  const show = { ...showFor('renewedmid', { state: 'active', subscriptionId: 'sub_1' }), published: settings };
  await store.saveShow(show);
  expect(await connect(show, 'renewedmid.com')).toMatchObject({ ok: true });
  // Lapsed, and a published site, so barred when the pass starts.
  await store.changePlan('renewedmid', () => ({ state: 'canceled', subscriptionId: 'sub_1' }));
  const fresh = (await store.getShow('renewedmid'))!;
  const later = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + domains.UNVERIFIED_MS + 60_000);
  const { hosting } = platform.platform;
  const list = hosting.listDomains.bind(hosting);
  const listing = vi.spyOn(hosting, 'listDomains').mockImplementation(async (projectId) => {
    await store.changePlan('renewedmid', () => ({ state: 'active', subscriptionId: 'sub_2', ended: ['sub_1'] }));
    return list(projectId);
  });
  const status = vi.spyOn(hosting, 'domainStatus');
  status.mockResolvedValue({ verified: true, misconfigured: false, records: [] });
  expect(await domains.reconcileDomains(fresh)).toMatchObject({ released: [] });
  status.mockRestore();
  listing.mockRestore();
  later.mockRestore();
  expect((await store.getDomain('renewedmid.com'))?.domain.state).toBe('live');
});

test('a kept domain a repair re-added but never verified goes live on the next pass, with no refresh', async () => {
  const show = { ...showFor('keptpass', { state: 'active', subscriptionId: 'sub_1' }), published: settings };
  await store.saveShow(show);
  expect(await connect(show, 'keptpass.com')).toMatchObject({ ok: true });
  await platform.fakeControls.verifyDomain!('keptpass.com');
  expect(await domains.refreshDomain(show, 'keptpass.com')).toMatchObject({ state: 'live' });
  const fresh = (await store.getShow('keptpass'))!;
  await platform.platform.hosting.removeDomain(fresh.projectId!, 'keptpass.com');
  // The repair re-adds it, then stops before Vercel says it's verified.
  const status = vi.spyOn(platform.platform.hosting, 'domainStatus').mockRejectedValueOnce(new Error('Vercel hiccup'));
  await expect(domains.reconcileDomains(fresh)).rejects.toThrow('Vercel hiccup');
  status.mockRestore();
  expect((await store.getDomain('keptpass.com'))!.domain).toMatchObject({ state: 'awaiting_dns', kept: true });
  // Both bindings are back, so nothing is missing: the next pass still asks.
  await platform.fakeControls.verifyDomain!('keptpass.com');
  expect(await domains.reconcileDomains(fresh)).toMatchObject({ restored: [] });
  expect((await store.getDomain('keptpass.com'))!.domain).toMatchObject({ state: 'live' });
});

test('a domain whose DNS turns right with the page closed goes live on the next hourly pass, and the site moves to it', async () => {
  const show = { ...showFor('closedpage', { state: 'active', subscriptionId: 'sub_1' }), published: settings };
  await store.saveShow(show);
  expect(await connect(show, 'closedpage.com')).toMatchObject({ ok: true, value: { state: 'awaiting_dns', proving: false } });
  const fresh = (await store.getShow('closedpage'))!;
  // Its DNS isn't right yet: a pass changes nothing.
  await domains.reconcileDomains(fresh);
  expect((await store.getDomain('closedpage.com'))!.domain.state).toBe('awaiting_dns');
  await platform.fakeControls.verifyDomain!('closedpage.com');
  const builds = fakeDeployments().length;
  await domains.reconcileDomains(fresh);
  expect((await store.getDomain('closedpage.com'))!.domain).toEqual({ state: 'live' });
  expect(fakeDeployments().slice(builds)).toEqual([expect.objectContaining({ siteUrl: 'https://closedpage.com' })]);
});

test('the host hears of a domain only once its TXT record is found', async () => {
  const show = showFor('prover', { state: 'trial' });
  await store.saveShow(show);
  const add = vi.spyOn(platform.platform.hosting, 'addDomain');
  const connected = await domains.connectDomain(show, 'podcast.provenshow.com');
  if (!connected.ok) throw new Error(connected.message);
  expect(connected.value).toMatchObject({
    proving: true,
    status: { title: 'Waiting for your TXT record…' },
    records: [
      {
        type: 'TXT',
        name: '_starpod.podcast',
        host: '_starpod.podcast.provenshow.com',
        value: expect.stringMatching(/^starpod-verify=[0-9a-f]{40}$/),
        found: false
      }
    ]
  });
  // DNS that already points here proves nothing, nor does asking again.
  const realLookup = platform.platform.dns.lookup;
  const lookup = vi.spyOn(platform.platform.dns, 'lookup').mockImplementation(async (host, types) => ({
    ...(await realLookup(host, types)),
    ...(host === 'podcast.provenshow.com' ? { cname: ['cname.vercel-dns.com'] } : {})
  }));
  expect(await domains.refreshDomain(show, 'podcast.provenshow.com')).toMatchObject({ proving: true });
  expect(await domains.connectDomain(show, 'podcast.provenshow.com')).toMatchObject({ value: { proving: true } });
  await domains.reconcileDomains((await store.getShow('prover'))!);
  expect(add).not.toHaveBeenCalled();
  lookup.mockRestore();

  // Another show's record, or this show's under another owner, isn't it.
  await prove({ id: 'someone-else', ownerId: 'u1' }, 'podcast.provenshow.com');
  await prove({ id: 'prover', ownerId: 'u2' }, 'podcast.provenshow.com');
  expect(await domains.refreshDomain(show, 'podcast.provenshow.com')).toMatchObject({ proving: true });
  expect(add).not.toHaveBeenCalled();

  await prove(show, 'podcast.provenshow.com');
  expect(await domains.refreshDomain(show, 'podcast.provenshow.com')).toMatchObject({
    proving: false,
    records: [{ type: 'CNAME', name: 'podcast' }]
  });
  expect(add).toHaveBeenCalledWith(expect.any(String), 'podcast.provenshow.com');
  add.mockRestore();
  await platform.fakeControls.verifyDomain!('podcast.provenshow.com');
  expect(await domains.refreshDomain(show, 'podcast.provenshow.com')).toMatchObject({ state: 'live' });
});

test('the TXT record sits right below the domain it proves', async () => {
  const { proofRecord } = await import('../src/server/domain-proof');
  const { hostOf } = await import('../src/lib/dns-check');
  for (const name of ['myshow.fm', 'podcast.myshow.fm', 'myshow.co.uk', 'example.com.example.com']) {
    expect(hostOf(proofRecord({ id: 's', ownerId: 'u1' }, name), name)).toBe(`_starpod.${name}`);
  }
});

test('a domain the host had before proof was asked for needs none', async () => {
  const show = showFor('grandfathered', { state: 'trial' });
  await store.saveShow(show);
  const { projectOf } = await import('../src/server/publish');
  const projectId = await projectOf(show);
  await store.addDomain('grandfathered', 'grandfathered.com', { state: 'awaiting_dns', records: [] });
  await platform.platform.hosting.addDomain(projectId, 'grandfathered.com');
  await platform.platform.hosting.addDomain(projectId, 'www.grandfathered.com', 'grandfathered.com');
  expect(await domains.refreshDomain(show, 'grandfathered.com')).toMatchObject({ state: 'awaiting_dns', proving: false });
  await platform.fakeControls.verifyDomain!('grandfathered.com');
  expect(await domains.refreshDomain(show, 'grandfathered.com')).toMatchObject({ state: 'live' });
});

test('a name only reserved by one show goes to the show that proves it', async () => {
  const holder = showFor('holder', { state: 'trial' });
  const owner = showFor('realowner', { state: 'trial' });
  await store.saveShow(holder);
  await store.saveShow(owner);
  expect(await domains.connectDomain(holder, 'reservedonly.com')).toMatchObject({ value: { proving: true } });

  // Told which record to add, and the holder keeps its place until then.
  const refused = await domains.connectDomain(owner, 'reservedonly.com');
  expect(refused).toMatchObject({ ok: false, status: 409 });
  expect(!refused.ok && refused.message).toMatch(/_starpod\.reservedonly\.com with the value starpod-verify=/);
  expect((await store.getDomain('reservedonly.com'))!.showId).toBe('holder');

  expect(await connect(owner, 'reservedonly.com')).toMatchObject({ ok: true, value: { proving: false } });
  expect((await store.getDomain('reservedonly.com'))!.showId).toBe('realowner');
  expect(await domains.refreshDomain(holder, 'reservedonly.com')).toBeNull();
  // And nobody takes it from a show that proved it.
  expect(await connect(holder, 'reservedonly.com')).toMatchObject({ ok: false, status: 409 });
});

test('a proven domain the host would not take says so, and the next check tries again', async () => {
  const show = showFor('hiccup', { state: 'trial' });
  await store.saveShow(show);
  await domains.connectDomain(show, 'hiccupshow.com');
  await prove(show, 'hiccupshow.com');
  const add = vi.spyOn(platform.platform.hosting, 'addDomain').mockRejectedValueOnce(new Error('Vercel hiccup'));
  expect(await domains.refreshDomain(show, 'hiccupshow.com')).toMatchObject({
    proving: true,
    status: { title: 'The domain is yours, but setting it up failed' }
  });
  add.mockRestore();
  expect(await domains.refreshDomain(show, 'hiccupshow.com')).toMatchObject({ proving: false });
});

test('while the host can’t answer, a waiting domain keeps its records on the page, and says that it wasn’t checked', async () => {
  const show = showFor('hostdown', { state: 'trial' });
  await store.saveShow(show);
  expect(await connect(show, 'hostdown.com')).toMatchObject({ ok: true });
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const status = vi.spyOn(platform.platform.hosting, 'domainStatus').mockRejectedValue(new Error('Vercel is down'));
  const unchecked = { name: 'hostdown.com', status: { tone: 'waiting', title: 'We couldn’t check your domain just now' } };
  const [view] = await domains.listDomains(show);
  expect(view).toMatchObject(unchecked);
  expect(view.records.map(({ type }) => type)).toEqual(['A', 'CNAME']);
  expect(log).toHaveBeenCalledWith(expect.stringContaining('hostdown.com'), expect.any(Error));
  expect(view.status.detail).toContain('still the ones to add');

  // What public DNS has by now is said, not asked for again.
  const realLookup = platform.platform.dns.lookup;
  const added = new Map(view.records.map(({ type, host, value }) => [host, type === 'A' ? { a: [value] } : { cname: [value] }]));
  const lookup = vi.spyOn(platform.platform.dns, 'lookup').mockImplementation(async (host, types) => ({
    ...(await realLookup(host, types)),
    ...(host === 'hostdown.com' ? added.get(host) : {})
  }));
  const some = await domains.refreshDomain(show, 'hostdown.com');
  expect(some).toMatchObject(unchecked);
  expect(some!.status.detail).toContain('We found 1 of the 2 records below');
  lookup.mockImplementation(async (host, types) => ({ ...(await realLookup(host, types)), ...added.get(host) }));
  const all = await domains.refreshDomain(show, 'hostdown.com');
  expect(all).toMatchObject({ ...unchecked, records: [{ found: true }, { found: true }] });
  expect(all!.status.detail).toContain('Every record below is in place');
  lookup.mockRestore();

  // One that was live, put back after a Remove that failed, has no records to point to.
  await store.saveShow(showFor('hostdownkept', { state: 'trial' }));
  const wasLive = (await store.getShow('hostdownkept'))!;
  await store.addDomain('hostdownkept', 'hostdownkept.com', { state: 'awaiting_dns', records: [], kept: true });
  const kept = await domains.refreshDomain(wasLive, 'hostdownkept.com');
  expect(kept).toMatchObject({ name: 'hostdownkept.com', records: [], status: { title: unchecked.status.title } });
  expect(kept!.status.detail).not.toMatch(/records? below/);
  status.mockRestore();
  expect(await domains.refreshDomain(show, 'hostdown.com')).toMatchObject({ status: { title: 'Waiting for your DNS…' } });

  // The same before it is proved, when the host is asked whether it has the name already.
  const { projectOf } = await import('../src/server/publish');
  const proving = showFor('hostdownproving', { state: 'trial' });
  await store.saveShow(proving);
  await projectOf(proving);
  const list = vi.spyOn(platform.platform.hosting, 'listDomains').mockRejectedValue(new Error('Vercel is down'));
  expect(await domains.connectDomain(proving, 'hostdownproving.com')).toMatchObject({ ok: true, value: { proving: true } });
  const [waiting] = await domains.listDomains(proving);
  expect(waiting).toMatchObject({ proving: true, status: { title: 'We couldn’t check your domain just now' } });
  expect(waiting.records.map(({ type }) => type)).toEqual(['TXT']);
  list.mockRestore();
  log.mockRestore();
});

/** A connect cut short once the host had the domain: attached, and still marked `attaching`. */
const cutShort = async (id: string, name: string) => {
  const show = showFor(id, { state: 'trial' });
  await store.saveShow(show);
  const { projectOf } = await import('../src/server/publish');
  const projectId = await projectOf(show);
  await store.addDomain(id, name, { state: 'awaiting_dns', records: [], attaching: true });
  await platform.platform.hosting.addDomain(projectId, name);
  return { show, projectId };
};

test('a connect cut short once the host had the domain finishes without a TXT record', async () => {
  const checked = await cutShort('cutrefresh', 'cutrefresh.com');
  expect(await domains.refreshDomain(checked.show, 'cutrefresh.com')).toMatchObject({ proving: false });
  expect([...(await platform.platform.hosting.listDomains(checked.projectId))].sort()).toEqual([
    'cutrefresh.com',
    'www.cutrefresh.com'
  ]);
  const again = await cutShort('cutconnect', 'cutconnect.com');
  expect(await domains.connectDomain(again.show, 'cutconnect.com')).toMatchObject({ ok: true, value: { proving: false } });
});

test('finishing a connect that was cut short keeps the binding if the host fails', async () => {
  const { show, projectId } = await cutShort('cutfail', 'cutfail.com');
  const status = vi.spyOn(platform.platform.hosting, 'domainStatus').mockRejectedValueOnce(new Error('Vercel hiccup'));
  expect(await domains.refreshDomain(show, 'cutfail.com')).toMatchObject({ proving: true });
  status.mockRestore();
  // Without the binding, it would need a TXT record nobody asked for.
  expect(await platform.platform.hosting.listDomains(projectId)).toContain('cutfail.com');
  expect(await domains.refreshDomain(show, 'cutfail.com')).toMatchObject({ proving: false });
});

test('a name the host already has for one show isn’t taken by another that proves it', async () => {
  const { projectId } = await cutShort('cuttaken', 'cuttaken.com');
  const other = showFor('cuttaker', { state: 'trial' });
  await store.saveShow(other);
  expect(await connect(other, 'cuttaken.com')).toMatchObject({ ok: false, status: 409 });
  expect((await store.getDomain('cuttaken.com'))!.showId).toBe('cuttaken');
  expect(await platform.platform.hosting.listDomains(projectId)).toContain('cuttaken.com');
});

test('a domain waiting on a lapsed plan says the plan is what it waits for', async () => {
  const waiting = async (id: string, plan: Show['plan'], attaching?: true) => {
    const show = { ...showFor(id, plan), published: settings };
    await store.saveShow(show);
    await store.addDomain(id, `${id}.com`, { state: 'awaiting_dns', records: [], ...(attaching && { attaching }) });
    // The record being there changes nothing until the plan is back.
    await prove(show, `${id}.com`);
    return domains.refreshDomain(show, `${id}.com`);
  };
  const renew = { status: { tone: 'action', title: 'Renew Standard to connect this domain' } };
  expect(await waiting('planended', { state: 'canceled', subscriptionId: 'sub_1' }, true)).toMatchObject({ proving: true, ...renew });
  expect(await waiting('planendedlater', { state: 'canceled', subscriptionId: 'sub_1' })).toMatchObject({ proving: false, ...renew });
  expect(await waiting('planpaused', { state: 'paused', subscriptionId: 'sub_1' } as Show['plan'], true)).toMatchObject({
    status: { title: 'Resume Standard to connect this domain' }
  });
});
