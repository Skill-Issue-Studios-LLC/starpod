import { expect, test } from 'vitest';

import { changes } from '../src/lib/changes';
import { suggestCollections } from '../src/lib/collection-suggestions';
import { addedByTitle, byDate, collectable, countOf, moved, withEpisodes, withoutEpisode } from '../src/lib/collections';
import { draftProblems } from '../src/lib/fields';
import { type FeedEpisode, parseEpisodes } from '../src/server/feed';
import { roleOn } from '../src/server/cast';
import { castFileOf } from '../src/server/site/cast-file';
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
  expect(suggestCollections('My Show', episodes, [collection({ title: 'Tea', episodes: [] })])).toHaveLength(1);
  expect(suggestCollections('My Show', episodes, [collection({ title: 'Everything', episodes: episodes.map(({ id }) => id) })])).toEqual([]);
});

test('a series is not suggested again once it is renamed and goes on by itself', () => {
  const signals = collection({ title: 'Signals, the series', match: ['Signals'], episodes: ['1', '2', '3'] });
  const episodes = titled('Signals, Part 1', 'Signals, Part 2', 'Signals, Part 3', 'Signals, Part 4', ...others);
  expect(suggestCollections('My Show', episodes, [signals])).toEqual([]);
  expect(suggestCollections('My Show', episodes, [withoutEpisode(signals, '2')])).toEqual([]);
});

test('thousands of episodes with the same keywords take no time', () => {
  const keywords = Array.from({ length: 10 }, (_, i) => `word ${i}`);
  const episodes = Array.from({ length: 6000 }, (_, i) => ({ ...titled(`${i}`)[0]!, id: `${i}`, ...(i < 3500 && { keywords }) }));
  const start = performance.now();
  expect(suggestCollections('My Show', episodes)).toHaveLength(6);
  expect(performance.now() - start).toBeLessThan(300);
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

test('an item with nothing to play is in no collection, and a host’s run can still end at it', () => {
  const cover = '<enclosure url="https://a.example/cover.jpg" type="image/jpeg"/>';
  const episodes = read(item(3), item(2, '', cover), item(1));
  expect(collectable(episodes).map(({ id }) => id)).toEqual(['1', '3']);
  const ids = episodes.map(({ id }) => id);
  const left = { id: 'mo', name: 'Mo', bio: '', photo: null, hosting: { until: '2' }, exceptions: {} };
  expect(ids.map((id) => roleOn(left, id, ids))).toEqual(['host', 'host', null]);
});

test('of two items with one guid, a collection has the later in the feed, and both credit their people', () => {
  const dated = (id: string, title: string, day: number, more = '') =>
    `<item><guid>${id}</guid><title>${title}</title>${more}<pubDate>0${day} Jan 2024 00:00:00 GMT</pubDate><enclosure url="https://a.example/${title}.mp3" type="audio/mpeg"/></item>`;
  const episodes = read(
    dated('a', 'New', 3, '<podcast:person role="guest">Jane</podcast:person>'),
    dated('b', 'Mid', 2),
    dated('a', 'Old', 1)
  );
  expect(collectable(episodes).map(({ id, title }) => [id, title])).toEqual([
    ['a', 'Old'],
    ['b', 'Mid']
  ]);
  expect(castFileOf([], [], episodes).appearances).toEqual([{ episode: 'a', personId: 'jane', isHost: false }]);
});

test('a keyword that reads as true or a number is still a word', () => {
  const keywords = read(...['true', 'false', '007'].map((word, i) => item(i + 1, `<itunes:keywords>${word}</itunes:keywords>`)));
  expect(keywords.flatMap((episode) => episode.keywords).toSorted()).toEqual(['007', 'false', 'true']);
});

const collection = (change: Partial<ShowCollection> = {}): ShowCollection => ({ slug: 'advent', title: 'Advent', episodes: ['2'], ...change });

test('words add the other episodes with them in their titles, oldest first', () => {
  const episodes = titled('Advent: One', 'Advent: Two', 'Rain', 'Advent: Three');
  expect(addedByTitle(collection(), episodes)).toEqual([]);
  expect(addedByTitle(collection({ match: ['advent'] }), episodes).map(({ id }) => id)).toEqual(['1', '4']);
  expect(countOf(collection({ match: ['advent'], episodes: ['2', 'gone'] }), episodes)).toBe(3);
  // Nothing typed yet matches nothing, rather than everything.
  expect(addedByTitle(collection({ match: [''] }), episodes)).toEqual([]);
});

test('an episode taken out stays out, until it is put back', () => {
  const episodes = titled('Advent: One', 'Advent: Two', 'Advent: Three');
  const added = (made: ShowCollection) => addedByTitle(made, episodes).map(({ id }) => id);
  const without = withoutEpisode(withoutEpisode(collection({ match: ['advent'] }), '2'), '3');
  expect(without.episodes).toEqual([]);
  expect(added(without)).toEqual(['1']);
  const back = withEpisodes(without, ['3'], episodes);
  expect(back).toMatchObject({ episodes: ['3'], exclude: ['2'] });
  expect(added(back)).toEqual(['1']);
  expect(withEpisodes(back, ['2'], episodes).exclude).toBeUndefined();
  // Without words nothing could bring it back.
  expect(withoutEpisode(collection(), '2')).toEqual(collection({ episodes: [] }));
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
    const files = siteFiles({ url: 'https://show.starpod.dev', contactToken: 'token' }, v.parse(ShowSettingsSchema, settings) as ShowSettings, titled('Advent: One', 'Advent: Two', 'Advent: Three', 'Advent: Four', 'Rain'));
    return JSON.parse(files.find(({ file }) => file === 'starpod.json')!.data as string).config;
  };
  const made = collection({ intro: 'Begin here.', match: ['advent'], exclude: ['3'] });
  // The episodes the editor shows, in its order.
  expect(configOf(draft([made])).collections).toEqual([{ slug: 'advent', title: 'Advent', intro: 'Begin here.', episodes: ['2', '1', '4'] }]);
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
  expect(changes(draft([collection()]), draft([collection({ exclude: ['3'] })]))).toEqual(['Advent’s episodes']);
  expect(changes(draft(), draft([]))).toEqual([]);
});
