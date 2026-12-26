import { readFileSync } from 'node:fs';

import { expect, test } from 'vitest';

import { draftFromFeed, episodeCount, parseFeed } from '../src/server/feed';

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
    fingerprint: expect.stringMatching(/^fixture-hero:71:[0-9a-f]{64}$/)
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
    fingerprint: expect.stringMatching(/^ep-2:2:/)
  });
});

const watchedXml = `<rss><channel>
  <title>Tea</title><description>About tea.</description><lastBuildDate>Tue, 22 Dec 2026 10:00:00 GMT</lastBuildDate>
  <itunes:image href="https://cdn.example/show.jpg?t=1"/>
  <item>
    <guid isPermaLink="false">ep-1</guid><title>One</title><pubDate>Mon, 21 Dec 2026 10:00:00 GMT</pubDate>
    <description>Short.</description>
    <content:encoded><![CDATA[<a href="https://shop.example/?id=7&amp;utm_source=feed">Shop</a>]]></content:encoded>
    <enclosure url="https://cdn.example/1.mp3?Expires=100&amp;Signature=abc" length="10" type="audio/mpeg"/>
    <itunes:duration>60</itunes:duration><itunes:image href="https://cdn.example/1.jpg?X-Amz-Date=1&amp;X-Amz-Signature=a&amp;v=1"/>
    <podcast:person role="guest" img="https://cdn.example/pat.jpg?token=a">Pat</podcast:person>
    <podcast:alternateEnclosure type="application/x-mpegURL"><podcast:source uri="https://cdn.example/1.m3u8?hdnts=1"/></podcast:alternateEnclosure>
  </item>
</channel></rss>`;
const fingerprint = (from: string | RegExp = '', to = '') => {
  const xml = watchedXml.replace(from, to);
  if (from) expect(xml).not.toBe(watchedXml);
  return parseFeed(xml, 'u').fingerprint;
};

test.each([
  ['a new episode', '<item>', '<item><guid>ep-2</guid><title>Two</title></item><item>'],
  ['the show’s title', '<title>Tea<', '<title>Tea Time<'],
  ['the show’s description', 'About tea.', 'All about tea.'],
  ['the show’s artwork', 'show.jpg?t=1', 'show.jpg?t=2'],
  ['a title', '<title>One<', '<title>Won<'],
  ['a date', 'Mon, 21 Dec', 'Sun, 20 Dec'],
  ['a summary', 'Short.', 'Shorter.'],
  ['show notes', '>Shop<', '>The shop<'],
  ['a link in the notes', '?id=7', '?id=8'],
  ['episode artwork', '&amp;v=1', '&amp;v=2'],
  ['audio', '1.mp3', '1-fixed.mp3'],
  ['a duration', '>60<', '>61<'],
  ['a person', '>Pat<', '>Pat Leaf<'],
  ['a person’s role', 'role="guest"', 'role="host"'],
  ['video', '1.m3u8', '2.m3u8'],
  ['a transcript', '</item>', '<podcast:transcript url="https://cdn.example/1.vtt" type="text/vtt"/></item>']
])('the fingerprint changes with %s', (_what, from, to) => {
  expect(fingerprint(from, to)).not.toBe(fingerprint());
});

test.each([
  ['the feed’s build date', '10:00:00 GMT</lastBuildDate>', '11:00:00 GMT</lastBuildDate>'],
  ['tags the site doesn’t show', '</title>', '</title><generator>v2</generator><ttl>5</ttl>'],
  ['the order of attributes', 'length="10" type="audio/mpeg"', 'type="audio/mpeg" length="10"'],
  ['an enclosure’s length', 'length="10"', 'length="11"'],
  ['how a date is written', '21 Dec 2026 10:00:00 GMT</pubDate>', '21 Dec 2026 05:00:00 -0500</pubDate>'],
  ['a signed audio link', 'Expires=100&amp;Signature=abc', 'Expires=200&amp;Signature=def'],
  ['a signed image link', 'X-Amz-Date=1&amp;X-Amz-Signature=a', 'X-Amz-Date=2&amp;X-Amz-Signature=b'],
  ['a signed photo', 'token=a', 'token=b'],
  ['a signed stream', 'hdnts=1', 'hdnts=2'],
  ['tracking in the notes', 'utm_source=feed', 'utm_source=rss'],
  ['a cover among the files, which the site leaves out', '</item>', '<media:thumbnail url="https://cdn.example/1.jpg"/></item>'],
  ['space between tags', /\n */g, ' ']
])('the fingerprint stays the same with a change to %s', (_what, from, to) => {
  expect(fingerprint(from, to)).toBe(fingerprint());
});

const withAudio = (url: string) => fingerprint('https://cdn.example/1.mp3?Expires=100&amp;Signature=abc', url);
test('where a signature stands in a link makes no difference', () => {
  const plain = withAudio('https://cdn.example/1.mp3?v=1&amp;w=2#t=5');
  for (const query of ['token=a&amp;v=1&amp;w=2', 'v=1&amp;token=a&amp;w=2', 'v=1&amp;w=2&amp;token=a']) {
    expect(withAudio(`https://cdn.example/1.mp3?${query}#t=5`)).toBe(plain);
  }
  expect(withAudio('https://cdn.example/1.mp3?token=a')).toBe(withAudio('https://cdn.example/1.mp3'));
});

test.each([
  ['a title', '<title>One<', (text: string) => `<title>${text}<`],
  ['a summary', 'Short.', (text: string) => text],
  ['show notes', '>Shop<', (text: string) => `>${text}<`],
  ['the show’s description', 'About tea.', (text: string) => text]
])('words in %s that look like a parameter count as words', (_what, from, to) => {
  expect(fingerprint(from, to('Debugging ?token=old'))).not.toBe(fingerprint(from, to('Debugging ?token=new')));
});

test('an address without a protocol is made stable, and words in an attribute stay', () => {
  const notes = (html: string) => fingerprint('>Shop<', `>Shop</a><img ${html}/><a><`);
  expect(notes('src="//cdn.example/1.jpg?Expires=1&amp;Signature=a"')).toBe(notes('src="//cdn.example/1.jpg?Expires=2&amp;Signature=b"'));
  for (const name of ['alt', 'title', 'aria-label']) {
    expect(notes(`${name}="https://a.example/?token=old"`)).not.toBe(notes(`${name}="https://a.example/?token=new"`));
  }
});

test('markup quoted in an attribute is words, not an address', () => {
  const notes = (html: string) => fingerprint('>Shop<', `>Shop</a><img ${html}/><a><`);
  for (const quoted of ['src="https://a.example/?token=old"', '<a href="https://a.example/?token=old">']) {
    expect(notes(`alt='${quoted}'`)).not.toBe(notes(`alt='${quoted.replace('old', 'new')}'`));
  }
  const signed = (token: string) => notes(`alt='a > b' src="https://a.example/1.jpg?token=${token}"`);
  expect(signed('old')).toBe(signed('new'));
});

const andItem = (item: string) => fingerprint('</channel>', `<item><guid>x</guid>${item}</item></channel>`);
test.each([
  ['a trailer', '<itunes:episodeType>trailer</itunes:episodeType><enclosure url="https://cdn.example/t.mp3" type="audio/mpeg"/>'],
  ['an item with no file to play', '']
])('an edit to %s, which the site leaves out, makes no difference', (_what, rest) => {
  expect(andItem(`<title>Soon</title>${rest}`)).toBe(andItem(`<title>Coming soon</title>${rest}`));
});

test.each([
  ['one title', 'Same', 'Same'],
  ['one title written two ways', '<![CDATA[Same &amp; Co]]>', '<![CDATA[Same & Co]]>']
])('an edit to a trailer counts when it moves an episode of %s to another address', (_what, dated, undated) => {
  // The undated one goes by the trailer's date, so which of the two is older changes.
  const file = '<enclosure url="https://cdn.example/2.mp3" type="audio/mpeg"/>';
  const feed = (trailerDate: string) =>
    fingerprint(
      '</channel>',
      `<item><guid>a</guid><title>${dated}</title><pubDate>Wed, 09 Dec 2026 10:00:00 GMT</pubDate>${file}</item>
      <item><guid>b</guid><title>${undated}</title>${file}</item>
      <item><guid>t</guid><title>Soon</title><pubDate>${trailerDate}</pubDate><itunes:episodeType>trailer</itunes:episodeType>${file}</item></channel>`
    );
  expect(feed('Tue, 01 Dec 2026 10:00:00 GMT')).not.toBe(feed('Tue, 15 Dec 2026 10:00:00 GMT'));
});

test('a feed whose item has no title, or a number for one, can be read', () => {
  expect(() => fingerprint('<title>One</title>', '')).not.toThrow();
  expect(() => fingerprint('<title>One<', '<title>1984<')).not.toThrow();
});

test.each([
  ['letters in an attribute', `src="data:image/png;base64,${'A'.repeat(200_000)}"`],
  ['quotes', '""'.repeat(2_000_000)],
  ['tags that never close', `<a "' `.repeat(200_000)],
  ['attributes that never close', `a="b' `.repeat(200_000)]
])('a long run of %s is read quickly', (_what, html) => {
  const start = performance.now();
  fingerprint('>Shop<', `>Shop</a><img ${html}/><a><`);
  expect(performance.now() - start).toBeLessThan(2000);
});

// Another hash for the same feed rebuilds every hosted show.
test('a feed keeps its fingerprint from one release to the next', () => {
  expect(fingerprint()).toBe('ep-1:1:ddd7459d8ef6cbf933cae89076b2c4eb0ede90a625a4500eec07335d6335cb00');
});

test('the episode count is read from the fingerprint', () => {
  expect(episodeCount(parseFeed(channelXml, 'u'))).toBe(2);
});

test('anything but an RSS feed is refused', () => {
  expect(() => parseFeed('<html><body>Not a feed</body></html>', 'u')).toThrow();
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
