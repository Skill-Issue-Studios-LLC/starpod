import { readFileSync } from 'node:fs';

import { expect, test, vi } from 'vitest';

import { parseFeed as parseStarpodFeed } from 'starpod/feed';

import { draftFromFeed, parseFeed, parseImages } from '../src/server/feed';

const fixtureXml = readFileSync('../../tests/fixture-site/feed/files/feed.xml', 'utf8');
const fixtureUrl = 'https://feed.fixture.example/show.xml';

test('reads the fixture feed', () => {
  expect(parseFeed(fixtureXml, fixtureUrl)).toEqual({
    url: fixtureUrl,
    title: 'The Fixture Show',
    description:
      'The Fixture Show is a made-up podcast that exists to test Starpod. Every episode is five minutes of silence.',
    artwork: 'https://art.fixture.example/show.jpg',
    // No people on the channel, so the newest episode's.
    people: [
      { name: 'AdaTheHost', role: 'host', href: 'https://example.com/ada' },
      { name: 'Grace Byte', role: 'host', href: 'https://example.com/grace' },
      {
        name: 'Feed Guest',
        role: 'guest',
        img: 'https://art.fixture.example/person-feed.jpg',
        href: 'https://example.com/feed-guest'
      }
    ],
    fingerprint: 'fixture-hero:71'
  });
});

const channelXml = `<?xml version="1.0"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:podcast="https://podcastindex.org/namespace/1.0">
<channel>
  <title>Tea &amp; Code</title>
  <description><![CDATA[<p>Two friends talk <b>tea</b>! And code.</p>]]></description>
  <itunes:author>Tea Co</itunes:author>
  <itunes:image href="https://example.com/art.jpg"/>
  <podcast:person>Mo Chai</podcast:person>
  <podcast:person role="Guest">Pat Leaf</podcast:person>
  <item><guid>ep-2</guid><title>Two</title></item>
  <item><guid>ep-1</guid><title>One</title></item>
</channel>
</rss>`;

test('channel people win, roles default to host, HTML and entities are cleaned', () => {
  const feed = parseFeed(channelXml, 'https://example.com/feed.xml');
  expect(feed).toMatchObject({
    title: 'Tea & Code',
    description: 'Two friends talk tea! And code.',
    author: 'Tea Co',
    artwork: 'https://example.com/art.jpg',
    people: [
      { name: 'Mo Chai', role: 'host' },
      { name: 'Pat Leaf', role: 'guest' }
    ],
    fingerprint: 'ep-2:2'
  });
});

test('a new episode changes the fingerprint', () => {
  const before = parseFeed(channelXml, 'u').fingerprint;
  const after = parseFeed(channelXml.replace('<item>', '<item><guid>ep-3</guid></item><item>'), 'u').fingerprint;
  expect(after).not.toBe(before);
});

test.each([
  ['Buzzsprout-20291256', 'Buzzsprout-20291256'],
  ['https://example.com/?p=1&#038;b=2', 'https://example.com/?p=1&b=2'],
  ['<![CDATA[ 37448 at https://example.com ]]>', '37448 at https://example.com'],
  ['0', '0'],
  ['007', '7'],
  ['3.10', '3.1'],
  ['1e3', '1000'],
  ['0x1F', '31'],
  ['12345678901234567', '12345678901234567'],
  ['', 'Two']
])('a saved fingerprint spells the guid %s as %s', (guid, spelled) => {
  const xml = channelXml.replace('<guid>ep-2</guid>', `<guid isPermaLink="false">${guid}</guid>`);
  expect(parseFeed(xml, 'u').fingerprint).toBe(`${spelled}:2`);
});

test.each([
  ['a web page', '<html><body>Not a feed</body></html>'],
  ['a show with no title', '<rss><channel><item><guid>1</guid></item></channel></rss>'],
  ['an Atom feed, whose audio Starpod does not read', '<feed><title>Tea</title><entry><title>One</title></entry></feed>']
])('%s is refused', (_what, xml) => {
  expect(() => parseFeed(xml, 'u')).toThrow();
});

test.each([
  ['a title with an attribute', '<title type="text">Tea</title>', { title: 'Tea' }],
  ['a title that reads as a number', '<title>3.10</title>', { title: '3.10' }],
  ['a title written twice', '<title>Tea</title><title>Code</title>', { title: 'Tea' }],
  ['a description with an attribute', '<title>T</title><description type="html">About</description>', { description: 'About' }],
  ['only a summary', '<title>T</title><itunes:summary>About</itunes:summary>', { description: 'About' }],
  ['two covers', '<title>T</title><itunes:image href="https://a.test/1.jpg"/><itunes:image href="https://a.test/2.jpg"/>', { image: 'https://a.test/1.jpg' }],
  ['a cover with no address first', '<title>T</title><itunes:image/><itunes:image href="https://a.test/2.jpg"/>', { image: 'https://a.test/2.jpg' }],
  ['both kinds of cover', '<title>T</title><itunes:image href="https://a.test/big.jpg"/><image><url>https://a.test/rss.jpg</url></image>', { image: 'https://a.test/rss.jpg' }]
])('the Studio shows what the site does for %s', (_what, tags, expected) => {
  const xml = `<rss><channel>${tags}</channel></rss>`;
  const { title, description, artwork = '' } = parseFeed(xml, 'u');
  expect({ title, description, image: artwork }).toMatchObject(expected);
  expect(parseStarpodFeed(xml)).toMatchObject({ title, description, image: artwork });
});

test('a draft is filled in from the feed', () => {
  const draft = draftFromFeed({ ...parseFeed(fixtureXml, fixtureUrl), appleId: '123' });
  expect(draft).toEqual({
    blurb: 'The Fixture Show is a made-up podcast that exists to test Starpod.',
    description:
      'The Fixture Show is a made-up podcast that exists to test Starpod. Every episode is five minutes of silence.',
    people: [
      { id: 'adathehost', name: 'AdaTheHost', bio: '', photo: null, website: 'https://example.com/ada', hosting: {}, exceptions: {} },
      { id: 'grace-byte', name: 'Grace Byte', bio: '', photo: null, website: 'https://example.com/grace', hosting: {}, exceptions: {} }
    ],
    sponsors: [],
    platforms: {
      apple: 'https://podcasts.apple.com/podcast/id123',
      appleIdNumber: '123',
      overcast: 'https://overcast.fm/itunes123'
    },
    rssFeed: fixtureUrl,
    theme: { accent: 292, mode: 'system' },
    analytics: true,
  });
});

test('with no people, the author hosts', () => {
  const feed = parseFeed(channelXml.replace(/<podcast:person[^]*?<\/podcast:person>/g, ''), 'u');
  expect(draftFromFeed(feed).people).toEqual([
    { id: 'tea-co', name: 'Tea Co', bio: '', photo: null, hosting: {}, exceptions: {} }
  ]);
});

test('a host’s photo in the feed becomes their photo', () => {
  const feed = parseFeed(
    channelXml.replace('<podcast:person>Mo Chai', '<podcast:person img="https://example.com/mo.jpg">Mo Chai'),
    'u'
  );
  expect(draftFromFeed(feed).people[0].photo).toBe('https://example.com/mo.jpg');
});

const cover = '<itunes:image href="https://example.com/art.jpg"/>';
test.each([
  ['two covers', `${cover}<itunes:image href="https://example.com/second.jpg"/>`, 'https://example.com/art.jpg'],
  ['an empty cover before a real one', `<itunes:image/>${cover}`, 'https://example.com/art.jpg'],
  ['a cover with no address', '<itunes:image/>', undefined],
  ['a cover with only other attributes', '<itunes:image alt="Tea"/>', undefined],
  ['a cover written as text', '<itunes:image>https://example.com/art.jpg</itunes:image>', undefined],
  ['no address, but an RSS image', '<itunes:image/><image><url>https://example.com/rss.jpg</url></image>', 'https://example.com/rss.jpg']
])('a feed is read with %s', (_what, tags, artwork) => {
  expect(parseFeed(channelXml.replace(cover, tags), 'u').artwork).toBe(artwork);
});

test('episode reads name a private address in words the owner can act on, as the feed check does', async () => {
  const { FeedError, readEpisodes } = await import('../src/server/feed');
  const read = readEpisodes('http://10.0.0.1/feed.xml');
  await expect(read).rejects.toBeInstanceOf(FeedError);
  await expect(read).rejects.toThrow('That is not a public web address.');
});

test('a page gets no episodes from a feed that is slow, and has them the next time', async () => {
  const { episodesForPage } = await import('../src/server/feed');
  vi.useFakeTimers();
  let answer = (_: Response) => {};
  const fetch = vi.spyOn(globalThis, 'fetch').mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
  const url = 'https://slow.example/feed.xml';
  const first = episodesForPage(url);
  await vi.advanceTimersByTimeAsync(3000);
  expect(await first).toEqual([]);
  answer(new Response(fixtureXml));
  expect(await episodesForPage(url)).toHaveLength(70);
  expect(fetch).toHaveBeenCalledTimes(1);
  fetch.mockRestore();
  vi.useRealTimers();
});

test('episode reads say what to do when the feed’s host answers with an error', async () => {
  const { readEpisodes } = await import('../src/server/feed');
  const fetch = vi.spyOn(globalThis, 'fetch');
  fetch.mockResolvedValueOnce(new Response('', { status: 503 }));
  await expect(readEpisodes('https://down.example/feed.xml')).rejects.toThrow(
    'That address answered with an error (503). Try again in a minute.'
  );
  fetch.mockResolvedValueOnce(new Response('', { status: 404 }));
  await expect(readEpisodes('https://moved.example/feed.xml')).rejects.toThrow('Copy the feed link again from your podcast host.');
  fetch.mockRestore();
});

test('the images are the show’s, then each episode’s and its people’s, newest first, each once', () => {
  const item = (day: number, art: string, person: string) =>
    `<item><title>${day}</title><pubDate>0${day} Jan 2026 00:00:00 GMT</pubDate><itunes:image href="${art}"/><podcast:person img="${person}">P</podcast:person></item>`;
  const images = parseImages(
    `<rss><channel><title>S</title><image><url>https://a.example/show.jpg</url></image>${item(1, 'https://a.example/1.jpg', 'https://a.example/p.jpg')}${item(2, 'https://a.example/2.jpg', 'https://a.example/p.jpg')}${item(3, 'https://a.example/show.jpg', 'data:image/png;base64,AA')}</channel></rss>`
  );
  expect(images).toEqual([
    'https://a.example/show.jpg',
    'https://a.example/2.jpg',
    'https://a.example/p.jpg',
    'https://a.example/1.jpg'
  ]);
});

test('a feed that names thousands of hosts makes a draft in no time', { timeout: 60_000 }, () => {
  const people = Array.from({ length: 20_000 }, () => ({ name: 'Ada', role: 'host' }));
  const start = performance.now();
  const draft = draftFromFeed({ url: fixtureUrl, title: 'Crowd', description: '', people, fingerprint: '1:1' });
  expect(performance.now() - start).toBeLessThan(1000);
  expect(draft.people).toHaveLength(50);
});
