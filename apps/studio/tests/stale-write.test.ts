import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterEach, beforeAll, expect, test, vi } from 'vitest';

import { hue, type Deployment } from '../src/server/model';

const migrations = resolve('drizzle');
let store: typeof import('../src/server/db/store');
let publish: typeof import('../src/server/publish');
let platform: (typeof import('../src/server/platform'))['platform'];

const left: Promise<unknown>[] = [];
vi.mock('@vercel/functions', () => ({ waitUntil: (work: Promise<unknown>) => void left.push(work) }));

beforeAll(async () => {
  for (const key of ['VERCEL_TOKEN', 'POLAR_ACCESS_TOKEN', 'RESEND_API_KEY', 'BLOB_READ_WRITE_TOKEN']) delete process.env[key];
  process.chdir(mkdtempSync(join(tmpdir(), 'starpod-stale-')));
  process.env.TURSO_DATABASE_URL = 'file:test.db';
  const { db } = await import('../src/server/db');
  await (await import('drizzle-orm/libsql/migrator')).migrate(db, { migrationsFolder: migrations });
  const { user } = await import('../src/server/db/schema');
  await db.insert(user).values({ id: 'u1', name: 'Ada', email: 'ada@example.com' });
  store = await import('../src/server/db/store');
  publish = await import('../src/server/publish');
  ({ platform } = await import('../src/server/platform'));
});
afterEach(() => vi.restoreAllMocks());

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
const publishes = { seq: 1, build: 2, settings, siteUrl: 'https://x.example', fingerprint: 'g:2' };

/** A published show with a rebuild sent eleven minutes ago, whose answer was lost. */
async function lostAnswer(id: string, rebuild: Partial<typeof publishes & { failedBefore: { count: number } }> = {}) {
  await store.saveShow({
    id,
    ownerId: 'u1',
    slug: id,
    feed: { url: settings.rssFeed, title: 'Fixture', description: '', people: [], fingerprint: 'g:1' },
    draft: settings,
    published: settings,
    publication: { seq: 1, build: 1, siteUrl: publishes.siteUrl },
    projectId: `prj_${id}`,
    claimToken: null,
    plan: { state: 'active', subscriptionId: 'sub_1' }
  });
  const pending: Deployment = {
    state: 'building',
    id: `pending:${id}`,
    target: 'production',
    startedAt: new Date(Date.now() - 11 * 60_000).toISOString(),
    publishes: { ...publishes, ...rebuild }
  };
  await store.saveDeployment(id, pending);
  return pending;
}

/** Has the host look for the build and find nothing, but say so only after `meanwhile`. */
const lateAnswer = (meanwhile: () => Promise<unknown>) =>
  vi.spyOn(platform.hosting, 'findDeployment').mockImplementationOnce(async () => {
    await meanwhile();
    return null;
  });

const rows = async (id: string) => (await store.deploymentsOf(id)).map((d) => `${d.id} ${d.state}`);

test('a check that hears late answers with the build another check found', async () => {
  const pending = await lostAnswer('found');
  const find = lateAnswer(() => publish.refreshDeployment(pending.id)).mockResolvedValue({ id: 'dpl_found' });
  const status = vi.spyOn(platform.hosting, 'deploymentStatus').mockResolvedValue({ state: 'building' });
  expect(await publish.refreshDeployment(pending.id)).toMatchObject({ id: 'dpl_found', state: 'building' });
  expect(await rows('found')).toEqual(['dpl_found building']);
  expect(find).toHaveBeenCalledTimes(2);

  status.mockResolvedValue({ state: 'ready', url: 'https://x.example' });
  expect(await publish.refreshDeployment('dpl_found')).toMatchObject({ state: 'ready' });
  expect(await rows('found')).toEqual(['dpl_found ready']);
});

test('a check that hears late leaves a build another check settled as it is', async () => {
  await lostAnswer('settled');
  await store.recordSubmitted('settled', 'pending:settled', { state: 'building', id: 'dpl_settled', target: 'production', startedAt: new Date().toISOString(), publishes });
  const status = vi.spyOn(platform.hosting, 'deploymentStatus').mockResolvedValue({ state: 'ready', url: 'https://x.example' });
  status.mockImplementationOnce(async () => {
    await publish.refreshDeployment('dpl_settled');
    return { state: 'error', message: 'No such deployment' };
  });
  expect(await publish.refreshDeployment('dpl_settled')).toMatchObject({ state: 'ready' });
  expect(await rows('settled')).toEqual(['dpl_settled ready']);
});

test('a check that hears late doesn’t bring back a build that was deleted', async () => {
  const pending = await lostAnswer('deleted');
  lateAnswer(() => store.deleteDeployment(pending.id));
  expect(await publish.refreshDeployment(pending.id)).toBeUndefined();
  expect(await rows('deleted')).toEqual([]);
});

test('an owner whose rebuild worked isn’t told that it failed', async () => {
  const pending = await lostAnswer('worked', { failedBefore: { count: 1 } });
  lateAnswer(() => publish.refreshDeployment(pending.id)).mockResolvedValue({ id: 'dpl_worked' });
  vi.spyOn(platform.hosting, 'deploymentStatus').mockResolvedValue({ state: 'ready', url: 'https://x.example' });
  vi.spyOn(platform.hosting, 'productionDeployment').mockResolvedValue({ id: 'dpl_worked', state: 'ready' });
  vi.spyOn(await import('../src/server/feed'), 'readEpisodes').mockResolvedValue({ episodes: [], fingerprint: 'g:3' } as never);
  const mail = vi.spyOn(platform.mailer, 'sendRebuildFailing');
  await publish.refreshDeployment(pending.id);

  expect(await publish.redeployIfStale('worked', 'g:3')).toMatchObject({ state: 'building' });
  await Promise.all(left.splice(0));
  expect(mail).not.toHaveBeenCalled();
});

test('a preview the host turned down isn’t brought back once it was deleted', async () => {
  await lostAnswer('refused');
  const reserved = 'pending:preview';
  await store.saveDeployment('refused', { state: 'building', id: reserved, target: 'preview', startedAt: new Date().toISOString() });
  vi.spyOn(await import('../src/server/feed'), 'readEpisodes').mockResolvedValue({ episodes: [], fingerprint: 'g:1' } as never);
  vi.spyOn(platform.hosting, 'deploy').mockImplementation(async () => {
    await store.deleteDeployment(reserved);
    throw Object.assign(new Error('bad files'), { statusCode: 400 });
  });
  const show = (await store.getShow('refused'))!;
  await expect(publish.deployPreview(show, settings, reserved)).rejects.toThrow('bad files');
  expect(await rows('refused')).toEqual(['pending:refused building']);
});

/** A rebuild of `id` that is published just after the next request has read the show. */
async function publishedMeanwhile(id: string, serves: string) {
  const { id: pending } = await lostAnswer(id);
  const rebuild = { ...publishes, siteUrl: await publish.siteUrl((await store.getShow(id))!) };
  await store.recordSubmitted(id, pending, { state: 'building', id: `dpl_${id}`, target: 'production', startedAt: new Date().toISOString(), publishes: rebuild });
  vi.spyOn(platform.hosting, 'deploymentStatus').mockResolvedValue({ state: 'ready', url: 'https://x.example' });
  vi.spyOn(platform.hosting, 'productionDeployment').mockResolvedValue({ id: serves, state: 'ready' });
  vi.spyOn(await import('../src/server/feed'), 'readEpisodes').mockResolvedValue({ episodes: [], fingerprint: publishes.fingerprint } as never);
  const { getShow } = store;
  vi.spyOn(store, 'getShow').mockImplementationOnce(async (showId) => {
    const show = await getShow(showId);
    await publish.refreshDeployment(`dpl_${id}`);
    return show;
  });
  return vi.spyOn(platform.hosting, 'deploy').mockResolvedValue({ id: `dpl_${id}_again`, url: '' });
}

test('a rebuild published while the hourly pass looks at the show isn’t sent again', async () => {
  const send = await publishedMeanwhile('twice', 'dpl_twice');
  expect(await publish.redeployIfStale('twice', publishes.fingerprint)).toBeNull();
  expect(send).not.toHaveBeenCalled();
});

test('a rebuild published while a billing event looks at the show isn’t sent again', async () => {
  const send = await publishedMeanwhile('billed', 'dpl_billed');
  await publish.syncWithPlan('billed');
  expect(send).not.toHaveBeenCalled();
});

test('but it is sent when production serves something else', async () => {
  const send = await publishedMeanwhile('replaced', 'dpl_untracked');
  expect(await publish.redeployIfStale('replaced', publishes.fingerprint)).toMatchObject({ id: 'dpl_replaced_again' });
  expect(send).toHaveBeenCalledOnce();
});

test('and Update from feed always builds: an edited episode keeps the feed’s fingerprint', async () => {
  const send = await publishedMeanwhile('edited', 'dpl_edited');
  expect(await publish.rebuildPublished((await store.getShow('edited'))!)).toMatchObject({ id: 'dpl_edited_again' });
  expect(send).toHaveBeenCalledOnce();
});

test('or when the feed has a newer episode than the one published meanwhile', async () => {
  const send = await publishedMeanwhile('newer', 'dpl_newer');
  const read = vi.mocked((await import('../src/server/feed')).readEpisodes);
  read.mockResolvedValue({ episodes: [], fingerprint: 'g:3' } as never);
  expect(await publish.redeployIfStale('newer', publishes.fingerprint)).toMatchObject({ id: 'dpl_newer_again', publishes: { fingerprint: 'g:3' } });
  expect(send).toHaveBeenCalledOnce();
  expect(read, 'the feed is read again').toHaveBeenCalledWith(settings.rssFeed, 0);
});

test('or, for a billing event, when the address has changed since', async () => {
  const send = await publishedMeanwhile('moved', 'dpl_moved');
  // The rebuild published meanwhile was for the address before this one.
  vi.spyOn(store, 'domainsOf').mockResolvedValue([
    { name: 'moved.example.com', domain: { state: 'live' }, since: new Date() }
  ] as never);
  await publish.syncWithPlan('moved');
  expect(send).toHaveBeenCalledOnce();
});

test('the hourly pass builds the feed as it is now, not one read minutes ago', async () => {
  const send = await publishedMeanwhile('cached', 'dpl_cached');
  const feed = await import('../src/server/feed');
  vi.mocked(feed.readEpisodes).mockRestore();
  let items = 0;
  const publishEpisode = () => (items += 1);
  vi.stubGlobal('fetch', async () => {
    const episodes = Array.from({ length: items }, (_, i) => `<item><guid>ep-${items - i}</guid><title>Episode ${items - i}</title><enclosure url="https://example.com/${items - i}.mp3" type="audio/mpeg" length="1"/></item>`);
    return new Response(`<rss version="2.0"><channel><title>F</title>${episodes.join('')}</channel></rss>`);
  });
  publishEpisode();
  const { fingerprint: older } = await feed.readEpisodes(settings.rssFeed, 0);
  publishEpisode();
  expect((await feed.readEpisodes(settings.rssFeed)).fingerprint, 'the older read is still cached').toBe(older);
  const { fingerprint: newer } = await feed.fetchFeed(settings.rssFeed);
  expect(newer).not.toBe(older);
  expect(await publish.redeployIfStale('cached', newer)).toMatchObject({ publishes: { fingerprint: newer } });
  expect(send).toHaveBeenCalledOnce();
  vi.unstubAllGlobals();
});

// Vercel's docs don't say which it answers for a deleted build; its SDK's types allow all three.
const refused = (statusCode: number) => () => Promise.reject(Object.assign(new Error('The deployment was not found'), { statusCode }));
test.each([
  ['a 404', 'gone404', refused(404)],
  ['a 410', 'gone410', refused(410)],
  ['the build, marked deleted', 'gonemarked', async () => ({ readyState: 'BUILDING', deletedAt: Date.now() })]
])('a build deleted at the host while it was going out, answered with %s, is given up on, so the show’s rebuilds go on', async (_, slug, answer) => {
  const { vercelHosting } = await import('../src/server/platform/vercel-hosting');
  const vercel = { deployments: { getDeployment: vi.fn(answer) } };
  const { deploymentStatus } = vercelHosting(vercel as never, 'team_1', 'sites.example', 'token');
  vi.spyOn(platform.hosting, 'deploymentStatus').mockImplementation(deploymentStatus);
  vi.spyOn(platform.hosting, 'findDeployment').mockResolvedValue(null);
  const { id: pending } = await lostAnswer(slug);
  const { publishes } = (await store.getDeployment(pending)) as Extract<Deployment, { state: 'building' }>;
  await store.deleteDeployment(pending);
  const sent = (minutesAgo: number): Deployment => ({
    state: 'building',
    id: `dpl_${slug}_${minutesAgo}`,
    target: 'production',
    startedAt: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
    publishes
  });
  // Vercel may not know of one it has only just taken.
  await store.saveDeployment(slug, sent(1));
  expect(await publish.refreshDeployment(`dpl_${slug}_1`)).toMatchObject({ state: 'building' });
  await store.deleteDeployment(`dpl_${slug}_1`);

  await store.saveDeployment(slug, sent(11));
  await publish.refreshBuildingDeployments();
  expect(await store.getDeployment(`dpl_${slug}_11`)).toMatchObject({ state: 'error', failed: { count: 1 } });
  // One still marked building would hold off every rebuild from here on.
  vi.stubGlobal('fetch', async () => new Response('<rss><channel><title>Fixture</title><item><guid>ep-2</guid><title>Two</title></item></channel></rss>'));
  expect(await publish.redeployIfStale(slug, 'g:2')).toMatchObject({ state: 'building' });
  vi.unstubAllGlobals();
});
