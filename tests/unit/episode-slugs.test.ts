import { describe, expect, it } from 'vitest';

import { episodeSlugs, type FeedItem } from 'starpod/src/lib/episode-slugs';

const AUDIO = [{ url: 'https://show.example/1.mp3' }];
const item = (title: string, rest: Partial<FeedItem> = {}): FeedItem => ({
  title,
  enclosures: AUDIO,
  ...rest
});
/** Episodes as most feeds list them: the newest first, without dates here. */
const slugs = (...episodes: Array<[title: string, number?: number]>) =>
  episodeSlugs(episodes.map(([title, itunes_episode]) => item(title, { itunes_episode })));

describe('episodeSlugs', () => {
  it('is the title where titles differ', () => {
    expect(slugs(['B side', 2], ['A side', 1])).toEqual(['b-side', 'a-side']);
  });

  it('keeps the oldest of a repeated title at its link, and numbers the others', () => {
    expect(slugs(['Mail', 50], ['Other', 49], ['Mail', 30], ['Mail', 10])).toEqual([
      'mail-50',
      'other',
      'mail-30',
      'mail'
    ]);
  });

  it('goes by date in a feed that lists the oldest first', () => {
    const [first, second, third] = [1, 2, 3].map((n) =>
      item('Mail', { itunes_episode: n, published: Date.UTC(2024, 0, n) })
    );
    expect(episodeSlugs([first!, second!])).toEqual(['mail', 'mail-2']);
    expect(episodeSlugs([first!, second!, third!])).toEqual(['mail', 'mail-2', 'mail-3']);
  });

  it('places an episode without a date by its neighbors', () => {
    const older = item('Contact', { itunes_episode: 17, published: Date.UTC(2024, 0, 2) });
    const oldest = item('Pilot', { published: Date.UTC(2024, 0, 1) });
    for (const published of [undefined, NaN]) {
      const newer = item('Contact 17', { itunes_episode: 18, published });
      expect(episodeSlugs([newer, older, oldest])).toEqual(['contact-17-18', 'contact-17', 'pilot']);
      expect(episodeSlugs([oldest, older, newer])).toEqual(['pilot', 'contact-17', 'contact-17-18']);
    }
  });

  it('keeps episodes of one date at their links when a newer one arrives', () => {
    const published = Date.UTC(2024, 0, 1);
    const [first, second] = [1, 2].map((n) => item('Mail', { itunes_episode: n, published }));
    const newer = item('Other', { published: published + 1 });
    expect(episodeSlugs([first!, second!])).toEqual(['mail', 'mail-2']);
    expect(episodeSlugs([first!, second!, newer])).toEqual(['mail', 'mail-2', 'other']);
    expect(episodeSlugs([newer, second!, first!])).toEqual(['other', 'mail-2', 'mail']);
  });

  it('has a slug for a title that is all punctuation', () => {
    expect(slugs(['?!', 2], ['!!!', 1])).toEqual(['episode-2', 'episode']);
  });

  it.each([
    ['Cafe\u0301 Résumé', 'caf\u00e9-résumé'],
    ["Cafe'\u0301", 'caf\u00e9'],
    ['আজ কী হ\u09df', 'আজ-কী-হ\u09af\u09bc']
  ])('gives %s the spelling its page’s file has', (title, slug) => {
    expect(slugs([title])).toEqual([slug]);
  });

  it('tells titles apart that differ only in how their accents are written', () => {
    expect(slugs(['Cafe\u0301', 2], ['Caf\u00e9', 1])).toEqual(['caf\u00e9-2', 'caf\u00e9']);
  });

  it('plays an untyped file whose address mentions an image', () => {
    const url = 'https://show.example/1.mp3?art=https://show.example/cover.jpg';
    expect(episodeSlugs([item('Hello', { enclosures: [{ url }] })])).toEqual(['hello']);
  });

  it('leaves /people to the list of hosts and guests', () => {
    expect(slugs(['People', 17])).toEqual(['people-17']);
  });

  it("moves a title off one of Starpod's own pages", () => {
    expect(
      episodeSlugs([
        item('Contact', { itunes_episode: 17 }),
        item('About', { itunes_episodeType: 'bonus' })
      ])
    ).toEqual(['contact-17', 'about-bonus']);
  });

  it('counts where there is no number', () => {
    expect(slugs(['Mail'], ['Mail'], ['Mail', 1])).toEqual(['mail-3', 'mail-2', 'mail']);
  });

  it('counts on past a number that another title has', () => {
    expect(slugs(['Mail'], ['Mail'], ['Mail'], ['Mail 4'], ['Mail'], ['Mail'])).toEqual([
      'mail-6',
      'mail-5',
      'mail-3',
      'mail-4',
      'mail-2',
      'mail'
    ]);
  });

  it('is quick with one title all through a long feed', () => {
    const start = performance.now();
    const all = slugs(...Array.from({ length: 20_000 }, (): [string] => ['Mail']));
    expect(performance.now() - start).toBeLessThan(2000);
    expect(all.at(0)).toBe('mail-20000');
    expect(new Set(all).size).toBe(20_000);
  });

  it('never moves a link when a newer title asks for it', () => {
    expect(slugs(['Contact', 17])).toEqual(['contact-17']);
    expect(slugs(['Contact 17', 18], ['Contact', 17])).toEqual(['contact-17-18', 'contact-17']);
  });

  it('has none for a trailer, or an item with nothing to play', () => {
    const cover = 'https://show.example/cover';
    expect(
      episodeSlugs([
        item('Hello', { itunes_episode: 1 }),
        item('Hello', { itunes_episodeType: 'trailer' }),
        item('Hello', { enclosures: [] }),
        item('Hello', { enclosures: [{ url: `${cover}.jpg?w=600` }, { url: `${cover}.bmp` }] }),
        item('Hello', { enclosures: [{ url: cover, type: 'image/png' }] })
      ])
    ).toEqual(['hello', undefined, undefined, undefined, undefined]);
  });
});
