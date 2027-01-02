import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import type { APIContext } from 'astro';
import { eq } from 'drizzle-orm';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';

import { HOUSE_ACCOUNT } from '../src/server/house-account';
import { hue, type Show } from '../src/server/model';
import type { FeedDown } from '../src/server/platform/types';

// The hourly route, hour by hour, on the fake platform and a scratch database,
// with feeds that go down and come back.
const HOUR = 60 * 60_000;
const START = Date.parse('2027-01-10T00:00:00Z');

let store: typeof import('../src/server/db/store');
let db: (typeof import('../src/server/db'))['db'];
let t: typeof import('../src/server/db/schema');
let platform: (typeof import('../src/server/platform'))['platform'];
let siteUrl: (typeof import('../src/server/publish'))['siteUrl'];
let cron: (typeof import('../src/pages/api/cron/feeds'))['GET'];

const background: Promise<unknown>[] = [];
vi.mock('@vercel/functions', () => ({ waitUntil: (work: Promise<unknown>) => void background.push(work) }));

beforeAll(async () => {
  for (const key of ['VERCEL_TOKEN', 'POLAR_ACCESS_TOKEN', 'RESEND_API_KEY', 'BLOB_READ_WRITE_TOKEN']) delete process.env[key];
  const migrations = resolve('drizzle');
  process.chdir(mkdtempSync(join(tmpdir(), 'starpod-feed-down-')));
  process.env.TURSO_DATABASE_URL = ':memory:';
  process.env.CRON_SECRET = 'cron-secret';
  ({ db } = await import('../src/server/db'));
  await (await import('drizzle-orm/libsql/migrator')).migrate(db, { migrationsFolder: migrations });
  t = await import('../src/server/db/schema');
  await db.insert(t.user).values([{ id: 'u1', name: 'Ada', email: 'ada@example.com' }, HOUSE_ACCOUNT]);
  store = await import('../src/server/db/store');
  ({ platform } = await import('../src/server/platform'));
  ({ siteUrl } = await import('../src/server/publish'));
  ({ GET: cron } = await import('../src/pages/api/cron/feeds'));
});

type Answer = () => Response | Promise<Response>;
const works: Answer = () =>
  new Response('<rss><channel><title>Fixture</title><item><guid>ep-1</guid><title>One</title></item></channel></rss>');
const gone: Answer = () => new Response('', { status: 404 });
/** What each feed answers; one that isn't here works. */
const feeds = new Map<string, Answer>();
const feedUrl = (id: string) => `https://feeds.example/${id}.xml`;

let mails: (FeedDown & { to: string })[] = [];
let clock = 0;

beforeEach(async () => {
  await db.delete(t.deployment);
  await db.delete(t.show);
  feeds.clear();
  mails = [];
  clock = 0;
  vi.useFakeTimers({ now: START, toFake: ['Date'] });
  vi.stubGlobal('fetch', async (url: URL) => (feeds.get(String(url)) ?? works)());
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(platform.mailer, 'sendFeedDown').mockImplementation(async (to, notice) => void mails.push({ to, ...notice }));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const settings = (rssFeed: string): Show['draft'] => ({
  blurb: 'b',
  description: 'd',
  people: [{ id: 'ada', name: 'Ada', bio: '', photo: 'ada.jpg', hosting: {}, exceptions: {} }],
  sponsors: [],
  platforms: {},
  rssFeed,
  theme: { accent: hue(292), mode: 'system' },
  analytics: true
});

/** A live show whose site is up to date. */
async function live(id: string, change: Partial<Show> = {}): Promise<Show> {
  const show: Show = {
    id,
    ownerId: 'u1',
    slug: id,
    feed: { url: feedUrl(id), title: `The ${id} show`, description: '', people: [], fingerprint: 'ep-1:1' },
    draft: settings(feedUrl(id)),
    published: settings(feedUrl(id)),
    publication: null,
    projectId: null,
    claimToken: null,
    plan: { state: 'active', subscriptionId: `sub_${id}` },
    ...change
  };
  await store.saveShow({ ...show, publication: show.published && { seq: 1, build: 1, siteUrl: await siteUrl(show) } });
  return show;
}

async function pass() {
  const request = new Request('http://localhost/api/cron/feeds', { headers: { authorization: 'Bearer cron-secret' } });
  const response = await cron({ request } as unknown as APIContext);
  expect((response as Response).status).toBe(200);
  await Promise.all(background.splice(0));
}

/** An hourly pass at each of the next `count` hours, and the hours at which a mail went out. */
async function hours(count: number) {
  const mailed: number[] = [];
  for (let i = 0; i < count; i++) {
    vi.setSystemTime(START + ++clock * HOUR);
    const before = mails.length;
    await pass();
    mailed.push(...mails.slice(before).map(() => clock));
  }
  return mailed;
}

test('the owner is told on days 1, 3 and 7 of an outage, then never again', async () => {
  await live('ada');
  feeds.set(feedUrl('ada'), gone);
  // The first pass that fails is at hour 1.
  expect(await hours(24)).toEqual([]);
  expect(await hours(24 * 40)).toEqual([25, 73, 169]);
  expect(mails).toEqual(
    (['first', 'again', 'last'] as const).map((stage, i) => ({
      to: 'ada@example.com',
      id: `ada/${START + HOUR}/${i + 1}`,
      stage,
      show: 'The ada show',
      feedUrl: feedUrl('ada'),
      found: 'Nothing is there anymore (error 404).',
      settingsUrl: expect.stringMatching(/\/app\/ada$/)
    }))
  );
});

test('a feed that comes back ends its emails, and the next outage starts at the first, a week after the last', async () => {
  await live('ada');
  feeds.set(feedUrl('ada'), gone);
  expect(await hours(80)).toEqual([25, 73]);
  feeds.delete(feedUrl('ada'));
  expect(await hours(1)).toEqual([]);
  feeds.set(feedUrl('ada'), gone);
  expect(await hours(24 * 20)).toEqual([73 + 168, 73 + 168 + 48, 73 + 168 + 144]);
  expect(mails.map((mail) => mail.stage)).toEqual(['first', 'again', 'first', 'again', 'last']);
});

test('a new address that isn’t published yet doesn’t start the emails over', async () => {
  const show = await live('ada');
  feeds.set(feedUrl('ada'), gone);
  await hours(30);
  const { down, downTold } = (await store.getShow('ada'))!.feed;
  expect(await store.moveFeed('ada', 'u1', { ...show.feed, url: feedUrl('moved'), title: 'Moved' })).toBe(true);
  expect((await store.getShow('ada'))!.feed).toEqual({ ...show.feed, url: feedUrl('moved'), title: 'Moved', down, downTold });
  expect(await hours(24 * 20)).toEqual([73, 169]);
});

test('a new address for a show whose feed was never down notes nothing', async () => {
  const show = await live('ada');
  await store.moveFeed('ada', 'u1', { ...show.feed, url: feedUrl('moved') });
  expect((await store.getShow('ada'))!.feed).toEqual({ ...show.feed, url: feedUrl('moved') });
});

test('one pass that reads the feed starts the day over', async () => {
  await live('ada');
  feeds.set(feedUrl('ada'), gone);
  await hours(23);
  feeds.delete(feedUrl('ada'));
  await hours(1);
  feeds.set(feedUrl('ada'), gone);
  // Down again from hour 25.
  expect(await hours(26)).toEqual([49]);
});

test('a feed that comes and goes is mailed about at most once a week', async () => {
  await live('ada');
  const mailed: number[] = [];
  for (let i = 0; i < 20; i++) {
    feeds.set(feedUrl('ada'), gone);
    mailed.push(...(await hours(30)));
    feeds.delete(feedUrl('ada'));
    mailed.push(...(await hours(2)));
  }
  expect(mailed[0]).toBe(25);
  expect(mailed.length).toBeGreaterThan(1);
  for (const [i, hour] of mailed.slice(1).entries()) expect(hour - mailed[i]).toBeGreaterThanOrEqual(7 * 24);
});

test('when most feeds fail at once nobody is told, and the hours don’t count', async () => {
  const ids = ['a', 'b', 'c', 'd', 'e'];
  for (const id of ids) await live(id);
  for (const id of ['a', 'b', 'c']) feeds.set(feedUrl(id), gone);
  expect(await hours(48)).toEqual([]);
  // Two are back, and the third is down by itself from hour 49.
  feeds.delete(feedUrl('a'));
  feeds.delete(feedUrl('b'));
  expect(await hours(24)).toEqual([]);
  expect(await hours(1)).toEqual([73]);
  expect(mails.map((mail) => mail.show)).toEqual(['The c show']);
});

test('hours when the fault was ours don’t count for a feed that had failed before them either', async () => {
  const ids = ['a', 'b', 'c', 'd', 'e'];
  for (const id of ids) await live(id);
  for (const id of ['a', 'b']) feeds.set(feedUrl(id), gone);
  await hours(1);
  for (const id of ['c', 'd']) feeds.set(feedUrl(id), gone);
  await hours(23);
  for (const id of ['c', 'd']) feeds.delete(feedUrl(id));
  // Hours 2 to 24 were ours, so hour 25 is the second that counts.
  expect(await hours(23)).toEqual([]);
  expect(await hours(1)).toEqual([48, 48]);
});

test.each([
  ['before its owner was told', 20],
  ['after', 30]
])('a feed that was down when the plan ended, %s, has a day of its own once it is paid for again', async (_, down) => {
  await live('ada');
  feeds.set(feedUrl('ada'), gone);
  await hours(down);
  await store.changePlan('ada', () => ({ state: 'canceled', subscriptionId: 'sub_ada' }));
  await hours(24 * 10);
  await store.changePlan('ada', () => ({ state: 'active', subscriptionId: 'sub_again' }));
  // Its site is back online.
  await db.delete(t.deployment);
  const again = clock + 1;
  expect(await hours(30)).toEqual([again + 24]);
});

test('feeds whose owners know don’t make the next one look like an outage', async () => {
  for (const id of ['a', 'b', 'c', 'd']) await live(id);
  for (const id of ['a', 'b']) feeds.set(feedUrl(id), gone);
  expect(await hours(25)).toEqual([25, 25]);
  feeds.set(feedUrl('c'), gone);
  // Three of four are down now.
  expect(await hours(25)).toEqual([50]);
  expect(mails.at(-1)!.show).toBe('The c show');
});

test('a mail that couldn’t be sent goes out on the next pass', async () => {
  await live('ada');
  feeds.set(feedUrl('ada'), gone);
  await hours(24);
  vi.mocked(platform.mailer.sendFeedDown).mockRejectedValueOnce(new Error('Resend is down'));
  expect(await hours(5)).toEqual([26]);
});

test.each<[string, Answer, string]>([
  ['an error', () => new Response('', { status: 503 }), 'It answers with an error (503).'],
  ['no answer', () => Promise.reject(new TypeError('fetch failed')), 'We can’t reach it.'],
  ['a web page', () => new Response('<html><title>Call 555-0100 to win</title></html>'), 'A web page is there now, not a podcast feed.'],
  ['another file', () => new Response('Call 555-0100 to win'), 'What is there now is not a podcast feed.']
])('the mail says in our own words that the address gives %s', async (_, answer, found) => {
  await live('ada');
  feeds.set(feedUrl('ada'), answer);
  await hours(25);
  expect(mails.map((mail) => mail.found)).toEqual([found]);
});

test('shows with no site online, or that nobody owns, get no mail', async () => {
  await live('ended', { plan: { state: 'canceled', subscriptionId: 'sub_1' } });
  await live('paused', { plan: { state: 'paused', subscriptionId: 'sub_2' } });
  await live('unpublished', { published: null });
  await live('unclaimed', { ownerId: HOUSE_ACCOUNT.id, plan: { state: 'trial' }, claimToken: 'token' });
  await live('deleted', { plan: { state: 'canceled', subscriptionId: 'sub_3' } });
  expect(await store.markDeleted('deleted', 'u1')).toBe(true);
  // Paid for again, but production still has the offline page.
  await live('offline');
  await store.saveDeployment('offline', { state: 'ready', id: 'dpl_offline', target: 'production', url: 'https://x.example', offline: true });
  await live('online');
  for (const id of ['ended', 'paused', 'unpublished', 'unclaimed', 'deleted', 'offline', 'online']) feeds.set(feedUrl(id), gone);
  await hours(48);
  expect(mails.map((mail) => mail.show)).toEqual(['The online show']);
});

test('a plan that ends while the last read is under way gets no mail', async () => {
  await live('ada');
  feeds.set(feedUrl('ada'), gone);
  await hours(24);
  feeds.set(feedUrl('ada'), async () => {
    await store.changePlan('ada', () => ({ state: 'canceled', subscriptionId: 'sub_ada' }));
    return gone();
  });
  expect(await hours(3)).toEqual([]);
});

test('a show deleted while its mail is sent keeps nothing of its feed', async () => {
  await live('ada');
  feeds.set(feedUrl('ada'), gone);
  await hours(24);
  vi.mocked(platform.mailer.sendFeedDown).mockImplementationOnce(async () => {
    await store.changePlan('ada', () => ({ state: 'canceled', subscriptionId: 'sub_ada' }));
    await store.markDeleted('ada', 'u1');
    await store.emptyDeletedShow('ada');
  });
  await hours(1);
  const [row] = await db.select({ feed: t.show.feed }).from(t.show).where(eq(t.show.id, 'ada'));
  expect(row.feed).toEqual({ url: '', title: '', description: '', people: [], fingerprint: '' });
});

test('another feed published meanwhile has a day of its own', async () => {
  const show = await live('ada');
  feeds.set(feedUrl('ada'), gone);
  await hours(20);
  const moved = settings(feedUrl('moved'));
  await store.publishIfNewer('ada', { seq: 2, build: 2, settings: moved, siteUrl: await siteUrl(show), fingerprint: 'ep-1:1' });
  feeds.set(feedUrl('moved'), gone);
  // Down from hour 21.
  expect(await hours(26)).toEqual([45]);
  expect(mails[0].feedUrl).toBe(feedUrl('moved'));
});
