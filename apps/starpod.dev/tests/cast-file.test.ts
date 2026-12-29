import { readFileSync } from 'node:fs';

import { parseFeed } from 'starpod/feed';
import { expect, test } from 'vitest';

import type { Person, Sponsor } from '../src/server/cast';
import { type FeedEpisode, parseEpisodes } from '../src/server/feed';
import { castFileOf } from '../src/server/site/cast-file';

const fixtureXml = readFileSync('../../tests/fixture-site/feed/files/feed.xml', 'utf8');

test('episodes are keyed as Starpod keys them, oldest first, without trailers', () => {
  const episodes = parseEpisodes(fixtureXml);
  // 71 items, less the trailer and one of the two that share a guid.
  expect(episodes).toHaveLength(69);
  // Starpod's id: the guid, else the audio's URL (one fixture item has no guid).
  const guids = new Set(parseFeed(fixtureXml).items.map(({ guid }) => guid));
  expect(episodes.filter((episode) => !guids.has(episode.id)).map((e) => e.id)).toEqual([
    'https://media.fixture.example/quiet-5min.mp3?item=34'
  ]);
  const dates = episodes.map((episode) => episode.published);
  expect(dates).toEqual(dates.toSorted((a, b) => a - b));
  expect(episodes.some((episode) => /trailer/i.test(episode.title))).toBe(false);
});

test('an episode with no guid is keyed by its audio', () => {
  const xml = `<rss><channel><title>T</title>
    <item><title>Old</title><pubDate>Mon, 01 Jan 2024 00:00:00 GMT</pubDate>
      <enclosure url="https://cdn.example/cover.jpg" type="image/jpeg"/>
      <enclosure url="https://cdn.example/old.mp3" type="audio/mpeg"/></item>
    <item><title>None at all</title></item>
  </channel></rss>`;
  expect(parseEpisodes(xml).map((episode) => episode.id)).toEqual(['https://cdn.example/old.mp3']);
});

test('an episode with no guid is keyed by its untyped audio, not its untyped cover', () => {
  const xml = `<rss><channel><title>T</title>
    <item><title>Old</title>
      <enclosure url="https://cdn.example/cover.jpg?w=600"/>
      <enclosure url="https://cdn.example/old.mp3"/></item>
    <item><title>Only a cover</title><enclosure url="https://cdn.example/cover.jpg"/></item>
  </channel></rss>`;
  expect(parseEpisodes(xml).map((episode) => episode.id)).toEqual(['https://cdn.example/old.mp3']);
});

test('attributes, numbers and odd media tags in one episode do not cost the show its list', () => {
  const xml = `<rss><channel><title>T</title>
    <item><guid>b</guid><title/><enclosure url="https://cdn.example/b.mp3"/><itunes:episodeType>1</itunes:episodeType><media:thumbnail>x</media:thumbnail></item>
    <item><guid>a</guid><title xml:lang="en">Old</title><pubDate xml:lang="en">Mon, 01 Jan 2024 00:00:00 GMT</pubDate>
      <enclosure url="https://cdn.example/a.mp3"/><itunes:episode xml:lang="en">0</itunes:episode><itunes:episodeType xml:lang="en">full</itunes:episodeType></item>
    <item><guid>t</guid><title>Soon</title><itunes:episodeType xml:lang="en">Trailer</itunes:episodeType></item>
  </channel></rss>`;
  expect(parseEpisodes(xml)).toEqual([
    { id: 'a', title: 'Old', number: '0', published: 1704067200000, people: [] },
    // No date of its own: newer than the one listed after it.
    { id: 'b', title: '', published: 0, people: [] }
  ]);
});

const person = (id: string, name: string, more: Partial<Person> = {}): Person => ({
  id,
  name,
  bio: '',
  photo: null,
  exceptions: {},
  ...more
});

const episode = (id: string, people: FeedEpisode['people'] = []): FeedEpisode => ({
  id,
  title: id,
  published: Number(id.slice(1)),
  people
});

test('the show’s people decide; feed tags fill in only what they leave open', () => {
  const people = [
    person('robbie', 'Robbie', { hosting: {}, exceptions: { e2: 'absent' } }),
    person('chuck', 'Chuck', { hosting: { until: 'e1' } })
  ];
  const episodes = [
    episode('e1', [{ name: 'chuck', role: 'guest' }]),
    episode('e2', [
      { name: 'Robbie', role: 'host' },
      { name: 'Chuck', role: 'guest' },
      { name: 'Jane', role: 'guest', img: 'https://cdn.example/jane.jpg' }
    ]),
    episode('e3', [{ name: 'Jane', role: 'guest' }])
  ];
  const file = castFileOf(people, [], episodes);
  expect(file.appearances).toEqual([
    // Chuck hosts e1 by his run, whatever the tag says.
    { episode: 'e1', personId: 'robbie', isHost: true },
    { episode: 'e1', personId: 'chuck', isHost: true },
    // Robbie is marked absent from e2: his tag does not bring him back.
    // Chuck's run is over, so his tag adds him, as a guest.
    { episode: 'e2', personId: 'chuck', isHost: false },
    { episode: 'e2', personId: 'jane', isHost: false },
    { episode: 'e3', personId: 'robbie', isHost: true },
    { episode: 'e3', personId: 'jane', isHost: false }
  ]);
  // Jane, whom only the feed names, is one person across episodes.
  expect(file.people).toEqual([
    { id: 'robbie', name: 'Robbie', img: null },
    { id: 'chuck', name: 'Chuck', img: null },
    { id: 'jane', name: 'Jane', img: 'https://cdn.example/jane.jpg' }
  ]);
});

test('a person’s bio and best link go with them, and a feed person’s link', () => {
  const file = castFileOf(
    [
      person('ada', 'Ada', { bio: 'Builds engines.', website: 'https://ada.example/', twitter: 'https://x.com/ada' }),
      person('bob', 'Bob', { website: 'javascript:alert(1)', twitter: 'https://x.com/bob', github: 'https://github.com/bob' }),
      person('cy', 'Cy', { website: '', github: 'https://github.com/cy' }),
      person('di', 'Di', { website: 'di.example' })
    ],
    [],
    [
      episode('e1', [
        { name: 'Jane', role: 'guest', href: 'https://jane.example/' },
        { name: 'Mal', role: 'guest', href: 'javascript:alert(1)' }
      ])
    ]
  );
  expect(file.people.map(({ id, bio, url }) => ({ id, bio, url }))).toEqual([
    { id: 'ada', bio: 'Builds engines.', url: 'https://ada.example/' },
    { id: 'bob', url: 'https://x.com/bob' },
    { id: 'cy', url: 'https://github.com/cy' },
    { id: 'di' },
    { id: 'jane', url: 'https://jane.example/' },
    { id: 'mal' }
  ]);
});

test('a feed person whose name slug is taken gets an id of their own', () => {
  const file = castFileOf(
    [person('jane', 'Jane Q', { hosting: {} })],
    [],
    [episode('e1', [{ name: 'Jane', role: 'guest' }])]
  );
  expect(file.people.map((p) => p.id)).toEqual(['jane', 'jane-2']);
  expect(file.appearances).toContainEqual({ episode: 'e1', personId: 'jane-2', isHost: false });
});

test('sponsors list against the episodes the feed still has', () => {
  const sponsors: Sponsor[] = [
    { id: 'acme', name: 'Acme', url: 'https://acme.example', logo: null, episodes: ['e2', 'gone'] },
    { id: 'bolt', name: 'Bolt', url: 'https://bolt.example', logo: null, episodes: ['e1', 'e2'], links: { e1: 'https://bolt.example/e1' } }
  ];
  const file = castFileOf([], sponsors, [episode('e1'), episode('e2')]);
  expect(file.sponsors).toEqual([
    { id: 'acme', name: 'Acme', url: 'https://acme.example', img: null },
    { id: 'bolt', name: 'Bolt', url: 'https://bolt.example', img: null }
  ]);
  expect(file.sponsorships).toEqual([
    { episode: 'e1', sponsorId: 'bolt', url: 'https://bolt.example/e1' },
    { episode: 'e2', sponsorId: 'acme' },
    { episode: 'e2', sponsorId: 'bolt' }
  ]);
});
