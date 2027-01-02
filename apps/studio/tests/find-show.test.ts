import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

let findShow: typeof import('../src/server/find-show').findShow;
let readTyped: typeof import('../src/server/find-show').readTyped;
let readNewFeed: typeof import('../src/server/onboarding').readNewFeed;
let limits: typeof import('../src/server/limits');
let db: typeof import('../src/server/db').db;
let t: typeof import('../src/server/db/schema');

const ada = { id: 'ada', email: 'ada@example.com' };
const feedXml = readFileSync('../../tests/fixture-site/feed/files/feed.xml', 'utf8');

// Entries as itunes.apple.com gives them (2026-12-28), less the prices and genres.
const whiskey = {
  wrapperType: 'track',
  kind: 'podcast',
  collectionId: 1552776603,
  trackId: 1552776603,
  artistName: 'Skill Issue Studios',
  collectionName: 'Whiskey Web and Whatnot',
  collectionViewUrl: 'https://podcasts.apple.com/us/podcast/whiskey-web-and-whatnot/id1552776603?uo=4',
  feedUrl: 'https://rss2.flightcast.example/whiskey.xml',
  artworkUrl30: 'https://is1-ssl.mzstatic.com/image/thumb/Podcasts221/mza_18086154673746048482.jpg/30x30bb.jpg',
  artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/Podcasts221/mza_18086154673746048482.jpg/100x100bb.jpg',
  trackCount: 266
};
const { feedUrl: _none, ...unlisted } = { ...whiskey, collectionId: 2, collectionName: 'Apple Only' };
const yelp = { kind: 'software', trackId: 284910350, trackName: 'Yelp', artistName: 'Yelp' };
const apple = (...results: object[]) => Response.json({ resultCount: results.length, results });

/** What each address answers; anything else is a 404. */
let web: Record<string, () => Response>;
let asked: string[];
const appleAsked = () => asked.filter((url) => url.startsWith('https://itunes.apple.com/'));

beforeAll(async () => {
  for (const key of ['VERCEL_TOKEN', 'POLAR_ACCESS_TOKEN', 'RESEND_API_KEY', 'BLOB_READ_WRITE_TOKEN']) delete process.env[key];
  process.env.TURSO_DATABASE_URL = `file:${join(mkdtempSync(join(tmpdir(), 'starpod-find-')), 'test.db')}`;
  process.env.STAFF_EMAILS = 'staff@starpod.dev';
  ({ db } = await import('../src/server/db'));
  const { migrate } = await import('drizzle-orm/libsql/migrator');
  await migrate(db, { migrationsFolder: 'drizzle' });
  t = await import('../src/server/db/schema');
  limits = await import('../src/server/limits');
  ({ findShow, readTyped } = await import('../src/server/find-show'));
  ({ readNewFeed } = await import('../src/server/onboarding'));
  const { platform } = await import('../src/server/platform');
  platform.directory = (await import('../src/server/platform/apple-directory')).appleDirectory;
});

let account = ada;
beforeEach(async () => {
  await db.delete(t.rateLimit);
  // Feeds are kept for ten minutes, by account.
  account = { ...ada, id: crypto.randomUUID() };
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

const SEARCH = 'https://itunes.apple.com/search';
const LOOKUP = 'https://itunes.apple.com/lookup';

test.each([
  ['Whiskey Web and Whatnot', { kind: 'name', name: 'Whiskey Web and Whatnot' }],
  [' Serial ', { kind: 'name', name: 'Serial' }],
  ['Re:Dev', { kind: 'name', name: 'Re:Dev' }],
  ['Podcast: The Movie', { kind: 'name', name: 'Podcast: The Movie' }],
  ['Dr.Death', { kind: 'name', name: 'Dr.Death' }],
  ['99% Invisible', { kind: 'name', name: '99% Invisible' }],
  ['https://feeds.example.com/show.xml', { kind: 'address', url: 'https://feeds.example.com/show.xml' }],
  ['feeds.example.com/show.xml', { kind: 'address', url: 'https://feeds.example.com/show.xml' }],
  ['feed://feeds.example.com/show.xml', { kind: 'address', url: 'https://feeds.example.com/show.xml' }],
  ['pcast:feeds.example.com/show.xml', { kind: 'address', url: 'https://feeds.example.com/show.xml' }],
  ['127.0.0.1:4000/show.xml', { kind: 'address', url: 'https://127.0.0.1:4000/show.xml' }],
  ['whiskey.fm', { kind: 'address', url: 'https://whiskey.fm' }],
  ['https://podcasts.apple.com/gb/podcast/whiskey-web-and-whatnot/id1552776603?i=1000', { kind: 'apple', id: '1552776603', country: 'gb' }],
  ['podcasts.apple.com/podcast/id1552776603', { kind: 'apple', id: '1552776603' }],
  ['https://podcasts.apple.com.example.com/podcast/id1', { kind: 'address', url: 'https://podcasts.apple.com.example.com/podcast/id1' }],
  ['https://open.spotify.com/show/19jTsKQyfHqTnYCb7OLWcS?si=1', { kind: 'spotify' }],
  ['spotify:show:19jTsKQyfHqTnYCb7OLWcS', { kind: 'spotify' }]
])('%s is read as what it is', (typed, expected) => {
  expect(readTyped(typed)).toEqual(expected);
});

test('an address that is not one is said to be', () => {
  expect(() => readTyped('https://my show/feed')).toThrow('That does not look like a web address.');
});

describe('a name', () => {
  test('gives the shows Apple lists, less those with no feed', async () => {
    web[SEARCH] = () => apple(whiskey, unlisted, yelp);
    await expect(findShow(account, 'whiskey web')).resolves.toEqual({
      ok: true,
      matches: [
        {
          appleId: '1552776603',
          title: 'Whiskey Web and Whatnot',
          author: 'Skill Issue Studios',
          artwork: whiskey.artworkUrl100,
          feedUrl: 'https://rss2.flightcast.example/whiskey.xml'
        }
      ]
    });
    expect(new URL(asked[0]).searchParams.get('term')).toBe('whiskey web');
  });

  test('gives six shows at most', async () => {
    web[SEARCH] = () => apple(...Array.from({ length: 25 }, (_, i) => ({ ...whiskey, collectionId: i })));
    expect(await findShow(account, 'whiskey')).toMatchObject({ matches: { length: 6 } });
  });

  test('with no match says so, and what else to do', async () => {
    web[SEARCH] = () => apple();
    await expect(findShow(account, 'zzqqxx')).rejects.toThrow(/has no show by that name.*paste your show’s RSS feed address/);
  });

  test.each([
    ['refuses', () => new Response('', { status: 403 })],
    ['answers with something else', () => new Response('<html>')],
    ['is unreachable', () => { throw new TypeError('fetch failed'); }]
  ])('when Apple %s, says so and what else to do', async (_how, answer) => {
    web[SEARCH] = answer;
    await expect(findShow(account, 'whiskey')).rejects.toThrow(/could not search Apple Podcasts.*paste your show’s RSS feed address/);
  });
});

describe('an Apple Podcasts link', () => {
  const link = 'https://podcasts.apple.com/gb/podcast/whiskey-web-and-whatnot/id1552776603';

  test('gives the feed Apple lists, looked up in the link’s country', async () => {
    web[LOOKUP] = () => apple(whiskey);
    web[whiskey.feedUrl] = () => new Response(feedXml);
    expect(await findShow(account, link)).toMatchObject({
      feed: { url: whiskey.feedUrl, title: 'The Fixture Show', appleId: '1552776603' }
    });
    // The link gave the id, so nothing searches for it by title.
    expect(appleAsked()).toHaveLength(1);
    expect(Object.fromEntries(new URL(asked[0]).searchParams)).toEqual({ entity: 'podcast', id: '1552776603', country: 'gb' });
  });

  test('to a show whose feed has gone says whose feed, and what the read found', async () => {
    web[LOOKUP] = () => apple(whiskey);
    await expect(findShow(account, link)).rejects.toThrow(
      'The feed Apple Podcasts lists for Whiskey Web and Whatnot could not be read. Nothing is at that address (404).'
    );
  });

  test.each([['nothing', []], ['an app', [yelp]], ['a show with no feed', [{ ...unlisted, collectionId: 1552776603 }]]])(
    'to %s says so',
    async (_what, results) => {
      web[LOOKUP] = () => apple(...results);
      await expect(findShow(account, link)).rejects.toThrow('Apple Podcasts has no feed for that link.');
    }
  );
});

test('a Spotify link asks for the name, and asks nobody', async () => {
  await expect(findShow(account, 'https://open.spotify.com/show/19jTsK')).rejects.toThrow('type your show’s name instead');
  expect(asked).toEqual([]);
});

describe('an address', () => {
  test('of a feed is read as before, with its Apple id when Apple lists that feed', async () => {
    web['https://feed.example.com/show.xml'] = () => new Response(feedXml);
    web[SEARCH] = () => apple({ ...whiskey, feedUrl: 'http://feed.example.com/show.xml/' });
    expect(await findShow(account, 'feed.example.com/show.xml')).toMatchObject({
      feed: { url: 'https://feed.example.com/show.xml', appleId: '1552776603' }
    });
  });

  test('of a website gives the podcast feed it links to, not its blog’s', async () => {
    web['https://show.example.com/'] = () =>
      new Response(`<!doctype html><html><head>
        <link rel="stylesheet" href="/x.css">
        <link rel="alternate" type="application/rss+xml" title="Comments" href="https://show.example.com/comments.xml">
        <link href='/feed?a=1&amp;b=2' type='application/rss+xml' rel='alternate' />
      </head></html>`);
    web['https://show.example.com/comments.xml'] = () => new Response('<rss><channel><title>Comments</title></channel></rss>');
    web['https://show.example.com/feed'] = () => new Response(feedXml);
    expect(await findShow(account, 'show.example.com')).toMatchObject({
      feed: { url: 'https://show.example.com/feed?a=1&b=2', title: 'The Fixture Show' }
    });
  });

  test('of a website is read as browsers read it: after redirects, spaces round =, no <html> up front', async () => {
    web['https://show.example.com/'] = () => new Response(null, { status: 302, headers: { location: '/podcast/' } });
    web['https://show.example.com/podcast/'] = () =>
      new Response(`<!-- ${'x'.repeat(2050)} --><link rel = "alternate" type = "application/rss+xml" href = "feed.xml">`);
    web['https://show.example.com/podcast/feed.xml'] = () => new Response(feedXml);
    expect(await findShow(account, 'show.example.com')).toMatchObject({
      feed: { url: 'https://show.example.com/podcast/feed.xml', title: 'The Fixture Show' }
    });
  });

  test('of a website passes over a blog that encloses only pictures and documents', async () => {
    const link = (href: string) => `<link rel="alternate" type="application/rss+xml" href="${href}">`;
    web['https://show.example.com/'] = () => new Response(`<html>${link('/blog.xml')}${link('/show.xml')}</html>`);
    web['https://show.example.com/blog.xml'] = () =>
      new Response('<rss><channel><title>Blog</title><item><title>Post</title><enclosure url="https://show.example.com/a.jpg" type="image/jpeg" length="1"/></item><item><title>Paper</title><enclosure url="https://show.example.com/a.pdf" type="application/pdf" length="1"/></item></channel></rss>');
    web['https://show.example.com/show.xml'] = () => new Response(feedXml);
    expect(await findShow(account, 'show.example.com')).toMatchObject({ feed: { title: 'The Fixture Show' } });
  });

  test('of a website with no podcast feed asks for the name', async () => {
    web['https://show.example.com/'] = () => new Response('<html><head></head></html>');
    await expect(findShow(account, 'show.example.com')).rejects.toThrow('That page doesn’t link to a podcast feed. Type your show’s name');
  });

  test('that a website’s link gives is held to public addresses too', async () => {
    web['https://show.example.com/'] = () =>
      new Response('<html><link rel="alternate" type="application/rss+xml" href="http://169.254.169.254/feed"></html>');
    await expect(findShow(account, 'show.example.com')).rejects.toThrow('doesn’t link to a podcast feed');
    expect(asked).toEqual(['https://show.example.com/']);
  });
});

describe('a show’s Apple id', () => {
  const feedUrl = 'https://feed.example.com/show.xml';
  beforeEach(() => {
    web[feedUrl] = () => new Response(feedXml);
  });

  test('comes along when its match is picked, without asking Apple again', async () => {
    expect(await findShow(account, feedUrl, '1552776603')).toMatchObject({ feed: { appleId: '1552776603' } });
    expect(appleAsked()).toEqual([]);
  });

  test('is kept on a feed that was already read without it', async () => {
    web[SEARCH] = () => apple();
    expect((await readNewFeed(account, feedUrl)).appleId).toBeUndefined();
    expect((await readNewFeed(account, feedUrl, '1552776603')).appleId).toBe('1552776603');
    expect((await readNewFeed(account, feedUrl)).appleId).toBe('1552776603');
  });

  test('reaches the new show however long confirming it took', async () => {
    web[SEARCH] = () => apple();
    const { POST } = await import('../src/pages/api/shows/index');
    const { getShowBySlug } = await import('../src/server/db/store');
    await db.insert(t.user).values({ id: account.id, name: 'Ada', email: `${account.id}@example.com` });
    const response = await POST({
      locals: { signedIn: { user: { ...account, email: `${account.id}@example.com` } } },
      request: new Request('https://starpod.studio/api/shows', {
        method: 'POST',
        body: JSON.stringify({ url: feedUrl, appleId: '1552776603', slug: 'kept-id' })
      })
    } as never);
    expect(response.status).toBe(201);
    expect((await getShowBySlug('kept-id'))!.feed.appleId).toBe('1552776603');
  });
});

test('checking a show’s new feed address again reads the feed again', async () => {
  const url = 'https://new.example.com/show.xml';
  const { POST, PUT } = await import('../src/pages/api/shows/[id]/feed');
  const { createShow } = await import('../src/server/onboarding');
  await db.insert(t.user).values({ id: account.id, name: 'Ada', email: `${account.id}@example.com` });
  const feed = { url: 'https://old.example.com/show.xml', title: 'Old', description: '', people: [], fingerprint: 'g:1', appleId: '1' };
  const show = await createShow(account, 'moving', feed);
  if (!('id' in show)) throw new Error('The show was refused.');
  const ask = async (route: typeof POST) => {
    const response = await route({
      params: { id: show.id },
      locals: { signedIn: { user: account } },
      request: new Request('https://starpod.studio/api', { method: 'POST', body: JSON.stringify({ url }) })
    } as never);
    return (await response.json()) as { title: string; episodes: unknown[] };
  };

  web[url] = () => new Response(feedXml.replace(/<item>[\s\S]*?<\/item>/, '').replace('The Fixture Show', 'Half Imported'));
  const half = await ask(POST);
  web[url] = () => new Response(feedXml);
  const whole = await ask(POST);
  expect([half.title, whole.title]).toEqual(['Half Imported', 'The Fixture Show']);
  expect(whole.episodes).toHaveLength(half.episodes.length + 1);

  // Using it takes what was shown, without another read.
  asked = [];
  expect(await ask(PUT)).toEqual(whole);
  expect(asked).toEqual([]);
});

describe('questions to Apple', () => {
  test('stop at an account’s limit, which leaves other accounts and pasted feeds alone', async () => {
    web[SEARCH] = () => apple(whiskey);
    const { APPLE_ASKS_PER_ACCOUNT_PER_HOUR: most } = limits;
    const began = Date.now() - 50 * 60_000;
    for (let i = 0; i < most; i++) expect(await limits.canAskApple(account, began + i * 60_000)).toEqual({ ok: true });
    expect(await findShow(account, 'whiskey')).toMatchObject({
      ok: false,
      message: expect.stringMatching(/Try again in about 10 minutes, or paste your show’s RSS feed address/)
    });

    web['https://feed.example.com/show.xml'] = () => new Response(feedXml);
    expect(await findShow(account, 'https://feed.example.com/show.xml')).toMatchObject({ ok: true, feed: { title: 'The Fixture Show' } });
    expect(appleAsked()).toEqual([]);
    expect((await findShow({ ...ada, id: 'grace' }, 'whiskey')).ok).toBe(true);
  });

  test('stop at everyone’s limit for the minute, and start again after it', async () => {
    const now = Date.now();
    const ask = (id: number, at = now) => limits.canAskApple({ id: `user-${id}`, email: 'u@example.com' }, at);
    const first = await Promise.all(Array.from({ length: limits.APPLE_ASKS_PER_MINUTE }, (_, i) => ask(i)));
    expect(first.every(({ ok }) => ok)).toBe(true);
    expect(await ask(1000)).toMatchObject({ ok: false, retryAfterSeconds: 60 });
    expect(await limits.canAskApple({ id: 's', email: 'staff@starpod.dev' }, now)).toEqual({ ok: true });
    expect(await ask(1000, now + 60_000)).toEqual({ ok: true });
  });
});
