// The public preview at /preview, which anybody may ask for: what it reads,
// what it refuses, and that it writes nothing a bill could follow.
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { beforeAll, beforeEach, afterEach, describe, expect, test, vi } from 'vitest';

let GET: typeof import('../src/pages/api/preview').GET;
let POST: typeof import('../src/pages/api/preview').POST;
let peekShow: typeof import('../src/server/peek').peekShow;
let limits: typeof import('../src/server/limits');
let db: typeof import('../src/server/db').db;
let t: typeof import('../src/server/db/schema');

const feedXml = readFileSync('../../tests/fixture-site/feed/files/feed.xml', 'utf8');
const SEARCH = 'https://itunes.apple.com/search';

// Reads are kept for five minutes, by address, so each test needs its own.
let FEED: string;
let feeds = 0;

const whiskey = () => ({
  collectionId: 1552776603,
  artistName: 'Skill Issue Studios',
  collectionName: 'Whiskey Web and Whatnot',
  feedUrl: FEED,
  artworkUrl100: 'https://art.example.com/show.jpg'
});
const apple = (...results: object[]) => Response.json({ resultCount: results.length, results });

let web: Record<string, () => Response>;
let asked: string[];

beforeAll(async () => {
  for (const key of ['VERCEL_TOKEN', 'POLAR_ACCESS_TOKEN', 'RESEND_API_KEY', 'BLOB_READ_WRITE_TOKEN']) delete process.env[key];
  process.env.TURSO_DATABASE_URL = `file:${join(mkdtempSync(join(tmpdir(), 'starpod-peek-')), 'test.db')}`;
  ({ db } = await import('../src/server/db'));
  const { migrate } = await import('drizzle-orm/libsql/migrator');
  await migrate(db, { migrationsFolder: 'drizzle' });
  t = await import('../src/server/db/schema');
  limits = await import('../src/server/limits');
  ({ GET, POST } = await import('../src/pages/api/preview'));
  ({ peekShow } = await import('../src/server/peek'));
  const { platform } = await import('../src/server/platform');
  platform.directory = (await import('../src/server/platform/apple-directory')).appleDirectory;
});

beforeEach(async () => {
  await db.delete(t.rateLimit);
  FEED = `https://feed.example.com/show-${++feeds}.xml`;
  asked = [];
  web = {};
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', async (input: string | URL) => {
    const url = String(input);
    asked.push(url);
    const { origin, pathname } = new URL(url);
    return (web[origin + pathname] ?? (() => new Response('', { status: 404 })))();
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** A GET of the route, as the page makes it. */
const ask = (params: Record<string, string>, client = '1.2.3.4') =>
  GET({
    request: new Request(`https://starpod.studio/api/preview?${new URLSearchParams(params)}`, {
      headers: { 'x-real-ip': client }
    }),
    url: new URL(`https://starpod.studio/api/preview?${new URLSearchParams(params)}`)
  } as never);

const bodyOf = async (response: Response) => (await response.json()) as Record<string, never>;

describe('a show a visitor asks for', () => {
  test('comes back as the feed, with only the episodes the page shows', async () => {
    web[FEED] = () => new Response(feedXml);
    const response = await ask({ show: FEED });
    expect(response.status).toBe(200);
    const { show } = (await bodyOf(response)) as unknown as {
      show: { title: string; episodes: { title: string }[]; episodeCount: number; artwork?: string };
    };
    expect(show.title).toBe('The Fixture Show');
    expect(show.episodes.length).toBeLessThanOrEqual(6);
    expect(show.episodeCount).toBeGreaterThan(show.episodes.length);
  });

  test('is a name’s matches when Apple lists some', async () => {
    web[SEARCH] = () => apple(whiskey());
    const { matches } = (await bodyOf(await ask({ show: 'whiskey web' }))) as unknown as { matches: unknown[] };
    expect(matches).toHaveLength(1);
  });

  test('may be held by the CDN, while a refusal and a failure may not', async () => {
    web[FEED] = () => new Response(feedXml);
    const found = await ask({ show: FEED });
    expect(found.headers.get('cache-control')).toBe('public, max-age=0, s-maxage=300');
    expect(found.headers.get('x-robots-tag')).toBe('noindex');

    const missing = await ask({ show: 'https://nothing.example.com/feed.xml' });
    expect(missing.status).toBe(422);
    expect(missing.headers.get('cache-control')).toBe('no-store');
  });

  test('is read once however many visitors ask within the five minutes', async () => {
    web[FEED] = () => new Response(feedXml);
    for (const client of ['1.1.1.1', '2.2.2.2', '3.3.3.3']) expect((await ask({ show: FEED }, client)).status).toBe(200);
    expect(asked.filter((url) => url === FEED)).toHaveLength(1);
  });

  test('is never asked for with POST', async () => {
    expect((await POST({} as never)).status).toBe(405);
  });
});

describe('what a visitor cannot do', () => {
  test('is make a show, a build, a project or an account', async () => {
    web[FEED] = () => new Response(feedXml);
    web[SEARCH] = () => apple(whiskey());
    expect((await ask({ show: FEED })).status).toBe(200);
    expect((await ask({ show: 'whiskey web' })).status).toBe(200);
    for (const table of [t.show, t.deployment, t.user]) {
      expect(await db.select().from(table)).toEqual([]);
    }
  });

  test('is read a feed before the lookup is counted', async () => {
    const { clientOf } = await import('../src/server/agents');
    const client = clientOf(new Request('https://starpod.studio/api/preview', { headers: { 'x-real-ip': '1.2.3.4' } }));
    for (let n = 0; n < limits.LOOKUPS_PER_VISITOR_PER_HOUR; n++) {
      expect(await limits.canLookUpShow(client, 'visitor')).toEqual({ ok: true });
    }
    web[FEED] = () => new Response(feedXml);
    const refused = await ask({ show: FEED }, '1.2.3.4');
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(asked).toEqual([]);
    // Somebody else still has their own.
    expect((await ask({ show: FEED }, '5.6.7.8')).status).toBe(200);
  });

  test('is use up what signed-in people and agents may look up', async () => {
    const client = 'greedy';
    for (let n = 0; n <= limits.LOOKUPS_BY_VISITORS_PER_HOUR; n++) await limits.canLookUpShow(client, 'visitor');
    expect(await limits.canLookUpShow(client, 'visitor')).toMatchObject({ ok: false });
    expect(await limits.canLookUpShow(client, 'agent')).toEqual({ ok: true });
  });

  test('is be told their address did it when everyone together reached the cap', async () => {
    for (let n = 0; n <= limits.LOOKUPS_BY_VISITORS_PER_HOUR; n++) await limits.canLookUpShow(`visitor-${n}`, 'visitor');
    const refused = await ask({ show: FEED });
    expect(refused.status).toBe(429);
    expect((await bodyOf(refused)).error).toMatch(/^A lot of shows are being looked up right now\. Try again in /);
  });

  test('is use up what signed-in people and agents may ask Apple', async () => {
    const { VISITOR } = await import('../src/server/visitor');
    const { HOUSE_ACCOUNT } = await import('../src/server/house-account');
    for (let n = 0; n <= limits.APPLE_ASKS_BY_VISITORS_PER_HOUR; n++) await limits.canAskApple(VISITOR);
    expect(await limits.canAskApple(VISITOR)).toMatchObject({ ok: false });
    expect(await limits.canAskApple({ id: HOUSE_ACCOUNT.id, email: HOUSE_ACCOUNT.email })).toEqual({ ok: true });
    expect(await limits.canAskApple({ id: 'ada', email: 'ada@example.com' })).toEqual({ ok: true });
  });

  test('is make us read a feed of any size', async () => {
    const huge = `<?xml version="1.0"?><rss><channel><title>Huge</title>${'<x/>'.repeat(1_200_000)}</channel></rss>`;
    web[FEED] = () => new Response(huge);
    const response = await ask({ show: FEED });
    expect(response.status).toBe(422);
    expect((await bodyOf(response)).error).toMatch(/larger than 4 MB/);
  });
});

describe('a feed written to do harm', () => {
  const hostile = `<?xml version="1.0"?><rss xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd"><channel>
    <title>&lt;script&gt;alert(1)&lt;/script&gt; Show</title>
    <description>${'very long '.repeat(400)}</description>
    <itunes:image href="javascript:alert(1)" />
    <item><title>${'x'.repeat(5000)}</title><enclosure url="https://a.example.com/1.mp3" type="audio/mpeg" length="1"/></item>
  </channel></rss>`;

  test('comes back as text, cut to a length, with no address a browser would run', async () => {
    web[FEED] = () => new Response(hostile);
    const { show } = (await bodyOf(await ask({ show: FEED }))) as unknown as {
      show: { title: string; description: string; artwork?: string; episodes: { title: string }[] };
    };
    expect(show.title).toBe('<script>alert(1)</script> Show');
    expect(show.description.length).toBeLessThanOrEqual(600);
    expect(show.artwork).toBeUndefined();
    expect(show.episodes[0].title.length).toBeLessThanOrEqual(200);
  });

  // One instance answers many visitors, so a slow read holds up all of them.
  test.each([
    ['a description of tags that never end', `<description><![CDATA[${'<p '.repeat(40_000)}]]></description>`],
    ['the same with a tag after them', `<description><![CDATA[${'<'.repeat(80_000)}<p>]]></description>`]
  ])('is read in no time: %s', { timeout: 60_000 }, async (_, description) => {
    web[FEED] = () => new Response(`<rss><channel><title>Slow</title>${description}</channel></rss>`);
    const start = performance.now();
    expect((await ask({ show: FEED })).status).toBe(200);
    expect(performance.now() - start).toBeLessThan(2000);
  });

  test('is read in no time when a page links to it', { timeout: 60_000 }, async () => {
    const page = FEED.replace('.xml', '');
    web[page] = () => new Response(`<html><link rel="alternate" type="application/rss+xml" href="${FEED}">`);
    web[FEED] = () => new Response('<enclosure '.repeat(30_000));
    const start = performance.now();
    expect((await ask({ show: page })).status).toBe(422);
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

test('a show behind a private address is refused without being fetched', async () => {
  const response = await ask({ show: 'http://169.254.169.254/feed.xml' });
  expect(response.status).toBe(422);
  expect((await bodyOf(response)).error).toMatch(/not a public web address/);
  expect(asked).toEqual([]);
});

test('peekShow refuses before it looks anything up', async () => {
  const client = 'door';
  for (let n = 0; n < limits.LOOKUPS_PER_VISITOR_PER_HOUR; n++) await limits.canLookUpShow(client, 'visitor');
  expect(await peekShow(client, 'whiskey web')).toMatchObject({ ok: false });
  expect(asked).toEqual([]);
});
