import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fillCollections } from 'starpod/src/lib/collections';
import type { Episode } from 'starpod/src/lib/rss';
import { validateStarpodConfig, type StarpodConfig } from 'starpod/src/utils/config';

const withCollections = (collections: unknown, pages?: unknown) =>
  validateStarpodConfig({
    blurb: 'A test show.',
    description: 'A show for testing Starpod.',
    hosts: [{ name: 'Test Host', bio: '' }],
    platforms: {},
    rssFeed: 'https://example.com/feed.xml',
    collections,
    pages
  } as StarpodConfig);

const collection = (over: object) => ({ slug: 'react', title: 'React', match: ['react'], ...over });

describe('the collections option', () => {
  it('takes a list of episodes, words to match, or both', () => {
    const collections = [
      collection({ slug: 'a', episodes: ['one'], match: undefined }),
      collection({ slug: 'b' }),
      collection({ slug: 'c', episodes: ['one'], intro: 'Hi.', description: 'Some.' })
    ];
    expect(withCollections(collections).collections).toHaveLength(3);
  });

  it.each([
    [{ slug: 'Start Here' }, /lowercase/],
    [{ title: '' }, /title/],
    [{ match: undefined }, /needs episodes, match, or both/],
    // Each would match every episode, or every word in "c".
    [{ match: ['c++'] }, /two or more/],
    [{ match: ['  '] }, /two or more/],
    [{ match: 'react' }, /list of words/]
  ])('refuses %o', (over, message) => {
    expect(() => withCollections([collection(over)])).toThrow(message);
  });

  it('names a key it does not know', () => {
    expect(() => withCollections([collection({ episode: ['one'] })])).toThrow(/episode"/);
  });

  it('refuses two collections with one slug', () => {
    expect(() => withCollections([collection({}), collection({})])).toThrow(/its own slug/);
  });

  it.each(['collections', 'collections/live'])('takes /%s from the site’s own pages only when it has collections', (path) => {
    const pages = [{ path, title: 'Ours', sections: [] }];
    expect(withCollections(undefined, pages).pages).toHaveLength(1);
    expect(withCollections([], pages).pages).toHaveLength(1);
    expect(() => withCollections([collection({})], pages)).toThrow(/pages: .*collections/);
  });
});

const episode = (id: string, title: string, content = '') =>
  ({ id, title, content, episodeSlug: title.toLowerCase().replaceAll(' ', '-') }) as Episode;

// Feed order: newest first.
const episodes = [
  episode('4', 'Career moves'),
  episode('3', 'All about React'),
  episode('2', 'Overreacting'),
  episode('1', 'Hello', '<p>Signals in React.</p>'),
  // Its slug is another episode's feed id.
  episode('0', '3')
];
const idsOf = (over: object) =>
  fillCollections([collection({ match: undefined, ...over })], episodes)[0]?.episodes.map(
    ({ id }) => id
  );

describe('filling collections', () => {
  const warn = vi.spyOn(console, 'warn');
  beforeEach(() => void warn.mockImplementation(() => {}));
  afterEach(() => void warn.mockReset());

  it('keeps the listed order, by feed id first and then by slug', () => {
    expect(idsOf({ episodes: ['1', 'career-moves', '3', '1'] })).toEqual(['1', '4', '3']);
    expect(warn).not.toHaveBeenCalled();
  });

  it('finds an episode by a slug in decomposed letters', () => {
    const cafe = { ...episode('5', 'Café'), episodeSlug: 'caf\u00e9' };
    const [found] = fillCollections(
      [collection({ match: undefined, episodes: ['cafe\u0301'] })],
      [cafe]
    );
    expect(found?.episodes).toEqual([cafe]);
  });

  it('matches the starts of words in titles, newest first', () => {
    expect(idsOf({ match: ['reac'] })).toEqual(['3']);
    expect(idsOf({ match: ['ABOUT', 'career'] })).toEqual(['4', '3']);
  });

  it('puts the newest match first in a feed that lists the oldest first', () => {
    const [first, second] = [1, 2].map((n) => ({
      ...episode(`${n}`, `React ${n}`),
      published: Date.UTC(2024, 0, n)
    }));
    const [found] = fillCollections([collection({})], [first!, second!]);
    expect(found?.episodes).toEqual([second, first]);
  });

  it('keeps a match without a date beside its neighbors in the feed', () => {
    const [newest, undated, oldest] = ([3, null, 1] as const).map((n, index) => ({
      ...episode(`${index}`, `React ${index}`),
      ...(n ? { published: Date.UTC(2024, 0, n) } : { published: Date.now(), undated: true as const })
    }));
    const [found] = fillCollections([collection({})], [newest!, undated!, oldest!]);
    expect(found?.episodes).toEqual([newest, undated, oldest]);
  });

  it('leaves out an episode that only mentions the word in its show notes', () => {
    expect(idsOf({ match: ['signals'] })).toBeUndefined();
  });

  it('needs every word of an entry', () => {
    expect(idsOf({ match: ['react about'] })).toEqual(['3']);
    expect(idsOf({ match: ['react career'] })).toBeUndefined();
  });

  it('puts matches after the listed episodes, each once', () => {
    expect(idsOf({ episodes: ['1'], match: ['react'] })).toEqual(['1', '3']);
    expect(idsOf({ episodes: ['3'], match: ['react'] })).toEqual(['3']);
  });

  it('skips an entry that names no episode, with a warning', () => {
    expect(idsOf({ episodes: ['nope', '1'] })).toEqual(['1']);
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/"react" lists "nope"/));
  });

  it('leaves out an empty collection, with a warning', () => {
    expect(fillCollections([collection({ match: ['zebra'] })], episodes)).toEqual([]);
    expect(warn).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/"react" has no episodes/));
  });
});
