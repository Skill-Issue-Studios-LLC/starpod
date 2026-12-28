import { expect, test } from 'vitest';

import { changes } from '../src/lib/changes';
import { suggestCollections } from '../src/lib/collection-suggestions';
import { addedByTitle, byDate, countOf, moved } from '../src/lib/collections';
import { draftProblems } from '../src/lib/fields';
import { type FeedEpisode, parseEpisodes } from '../src/server/feed';
import { hue, type ShowCollection, type ShowSettings, ShowSettingsSchema } from '../src/server/model';
import { siteFiles } from '../src/server/site/files';
import * as v from 'valibot';

/** Episodes with these titles, oldest first; ids are their places, from 1. */
const titled = (...titles: string[]): FeedEpisode[] =>
  titles.map((title, i) => ({ id: `${i + 1}`, title, published: i + 1, people: [] }));
const others = ['Hello World', 'On Bikes', 'On Bread', 'A Long Walk', 'Rain', 'Two Kettles', 'Why Tea?'];

test.each([
  ['a name before a colon', ['Advent: One', 'Advent: Two', 'Advent: Three'], 'Advent'],
  ['a numbered part', ['Signals, Part 1', 'Signals, Part 2', 'Signals, part 3'], 'Signals'],
  ['a name after the topic', ['Milk | Tea School', 'Cups | Tea School', 'Heat | Tea School'], 'Tea School'],
  ['a segment with guests', ['A11y Hour with Amber', 'A11y Hour with Mark', 'A11y Hour w/ Eric'], 'A11y Hour']
])('suggests a series that has %s, from its start', (_what, titles, title) => {
  expect(suggestCollections('My Show', titled(...titles, ...others))).toEqual([
    { title, match: title, episodes: ['1', '2', '3'] }
  ]);
});

test('ad credits, the show’s own name and pairs are no series', () => {
  const credits = others.map((title) => `${title} (Presented by Acme)`);
  expect(suggestCollections('My Show', titled(...credits, ...others))).toEqual([]);
  expect(suggestCollections('My Show', titled(...others.map((title) => `${title} | My Show`), 'a', 'b', 'c', 'd', 'e', 'f'))).toEqual([]);
  // A phrase on most episodes is how the show writes its titles.
  expect(suggestCollections('My Show', titled(...others.map((title) => `Daily: ${title}`), 'a'))).toEqual([]);
  expect(suggestCollections('My Show', titled('Advent: One', 'Advent: Two', ...others))).toEqual([]);
});

test('suggests the keywords a host puts on episodes, and nothing already made', () => {
  const tagged = (n: number, keywords: string) =>
    `<item><guid>${n}</guid><title>${others[n - 1]}</title><enclosure url="https://a.example/${n}.mp3" type="audio/mpeg"/><itunes:keywords>${keywords}</itunes:keywords></item>`;
  const episodes = parseEpisodes(
    `<rss><channel><title>S</title>${[1, 2, 3, 4, 5, 6, 7].map((n) => tagged(n, n < 4 ? 'React, tea' : n === 4 ? 'tea' : '')).join('')}</channel></rss>`
  );
  expect(episodes.find(({ id }) => id === '1')?.keywords).toEqual(['React', 'tea']);
  const all = suggestCollections('My Show', episodes);
  expect(all.map(({ title, episodes: ids, match }) => [title, ids.length, match])).toEqual([
    ['tea', 4, undefined],
    ['React', 3, undefined]
  ]);
  expect(suggestCollections('My Show', episodes, [{ title: 'Tea', episodes: [] }])).toHaveLength(1);
  expect(suggestCollections('My Show', episodes, [{ title: 'Everything', episodes: episodes.map(({ id }) => id) }])).toEqual([]);
});

test('a series whose name search can’t find is suggested without words', () => {
  expect(suggestCollections('My Show', titled('R & D: One', 'R & D: Two', 'R & D: Three', ...others))).toEqual([
    { title: 'R & D', episodes: ['1', '2', '3'] }
  ]);
});

test('an endless title names no series, and takes no time', () => {
  const endless = (n: number) => `Advent: ${n}${' '.repeat(20_000)}x`;
  const start = performance.now();
  expect(suggestCollections('My Show', titled(endless(1), endless(2), endless(3), ...others))).toEqual([]);
  expect(performance.now() - start).toBeLessThan(200);
});

const item = (n: number, more = '', file = `<enclosure url="https://a.example/${n}.mp3" type="audio/mpeg"/>`) =>
  `<item><guid>${n}</guid><title>Advent, Part ${n}</title>${file}${more}</item>`;
const read = (...items: string[]) => parseEpisodes(`<rss><channel><title>S</title>${items.join('')}</channel></rss>`);

test('parts that came out at the same moment are in the order of their numbers', () => {
  const part = (n: number) => item(n, `<pubDate>Mon, 01 Jan 2024 00:00:00 GMT</pubDate><itunes:episode>${n}</itunes:episode>`);
  expect(read(part(3), part(2), part(1)).map(({ id }) => id)).toEqual(['1', '2', '3']);
});

test('an item with nothing to play is no episode, as on the site', () => {
  const cover = '<enclosure url="https://a.example/cover.jpg" type="image/jpeg"/>';
  expect(read(item(3), item(2, '', cover), item(1, '', '')).map(({ id }) => id)).toEqual(['3']);
});

test('two items with one guid are one episode, the later in the feed', () => {
  const dated = (id: string, title: string, day: number) =>
    `<item><guid>${id}</guid><title>${title}</title><pubDate>0${day} Jan 2024 00:00:00 GMT</pubDate><enclosure url="https://a.example/${title}.mp3" type="audio/mpeg"/></item>`;
  expect(read(dated('a', 'New', 3), dated('b', 'Mid', 2), dated('a', 'Old', 1)).map(({ id, title }) => [id, title])).toEqual([
    ['a', 'Old'],
    ['b', 'Mid']
  ]);
});

test('a keyword that reads as true or a number is still a word', () => {
  const keywords = read(...['true', 'false', '007'].map((word, i) => item(i + 1, `<itunes:keywords>${word}</itunes:keywords>`)));
  expect(keywords.flatMap((episode) => episode.keywords).toSorted()).toEqual(['007', 'false', 'true']);
});

const collection = (change: Partial<ShowCollection> = {}): ShowCollection => ({ slug: 'advent', title: 'Advent', episodes: ['2'], ...change });

test('words add the other episodes with them in their titles, newest first', () => {
  const episodes = titled('Advent: One', 'Advent: Two', 'Rain', 'Advent: Three');
  expect(addedByTitle(collection(), episodes)).toEqual([]);
  expect(addedByTitle(collection({ match: ['advent'] }), episodes).map(({ id }) => id)).toEqual(['4', '1']);
  expect(countOf(collection({ match: ['advent'], episodes: ['2', 'gone'] }), episodes)).toBe(3);
  // Nothing typed yet matches nothing, rather than everything.
  expect(addedByTitle(collection({ match: [''] }), episodes)).toEqual([]);
});

test('sorting by date keeps an episode the feed has lost, where it was', () => {
  const episodes = titled('One', 'Two', 'Three');
  expect(byDate(['3', 'gone', '1', '2'], episodes)).toEqual(['1', 'gone', '2', '3']);
  expect(byDate(['1', 'gone', '3', '2'], episodes, true)).toEqual(['3', 'gone', '2', '1']);
});

test('an episode moves to another’s place', () => {
  expect(moved(['a', 'b', 'c', 'd'], 0, 2)).toEqual(['b', 'c', 'a', 'd']);
  expect(moved(['a', 'b', 'c', 'd'], 3, 1)).toEqual(['a', 'd', 'b', 'c']);
});

const draft = (collections?: ShowCollection[]): ShowSettings => ({
  blurb: 'Tea.',
  description: 'Tea, slowly.',
  people: [{ id: 'mo', name: 'Mo', bio: '', photo: null, hosting: {}, exceptions: {} }],
  sponsors: [],
  platforms: {},
  rssFeed: 'https://example.com/feed.xml',
  theme: { accent: hue(292), mode: 'system' },
  analytics: true,
  ...(collections && { collections })
});

test('the site gets its collections, and none when there are none', () => {
  const configOf = (settings: ShowSettings) => {
    const files = siteFiles({ url: 'https://show.starpod.dev' }, v.parse(ShowSettingsSchema, settings) as ShowSettings, []);
    return JSON.parse(files.find(({ file }) => file === 'starpod.json')!.data as string).config;
  };
  const made = collection({ intro: 'Begin here.', match: ['advent'] });
  expect(configOf(draft([made])).collections).toEqual([made]);
  expect(configOf(draft())).not.toHaveProperty('collections');
  expect(configOf(draft([]))).not.toHaveProperty('collections');
});

test('what stops a collection building is said before Publish', () => {
  expect(draftProblems(draft([collection({ match: ['advent'] })]))).toEqual([]);
  expect(draftProblems(draft([collection({ title: ' ' }), collection({ slug: 'b', match: ['advent', 'c'] })])).map(({ message }) => message)).toEqual([
    'A collection needs a name.',
    'Advent, new episodes: Use a word of two or more letters or digits.'
  ]);
});

test('a slug the site would refuse, or one used twice, is not saved', () => {
  const saves = (...slugs: string[]) => v.safeParse(ShowSettingsSchema, draft(slugs.map((slug) => collection({ slug })))).success;
  expect(saves('start-here', 'advent-2')).toBe(true);
  expect(saves('Start Here')).toBe(false);
  expect(saves('advent', 'advent')).toBe(false);
});

test('changes to collections are named', () => {
  const before = draft([collection(), collection({ slug: 'old', title: 'Old' })]);
  const after = draft([collection({ title: 'Advent 2026', episodes: ['2', '3'], intro: 'Hi' }), collection({ slug: 'new', title: 'New' })]);
  expect(changes(before, after)).toEqual(['Advent 2026’s name', 'Advent 2026’s intro', 'Advent 2026’s episodes', 'Added New', 'Removed Old']);
  expect(changes(draft(), draft([]))).toEqual([]);
});
