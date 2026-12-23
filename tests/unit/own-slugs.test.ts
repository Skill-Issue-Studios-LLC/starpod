import { describe, expect, it } from 'vitest';

import { ownSlugs } from 'starpod/src/lib/rss';

const slugs = (...episodes: Array<[slug: string, number?: string]>) =>
  ownSlugs(
    episodes.map(([episodeSlug, episodeNumber]) => ({ episodeSlug, episodeNumber }))
  ).map((episode) => episode.episodeSlug);

describe('ownSlugs', () => {
  it('leaves slugs that differ as they are', () => {
    expect(slugs(['b', '2'], ['a', '1'])).toEqual(['b', 'a']);
  });

  it('keeps the oldest of a repeated title at its link, and numbers the others', () => {
    expect(slugs(['mail', '50'], ['other', '49'], ['mail', '30'], ['mail', '10'])).toEqual([
      'mail-50',
      'other',
      'mail-30',
      'mail'
    ]);
  });

  it("moves a title off one of Starpod's own pages", () => {
    expect(slugs(['contact', '17'], ['about', 'Bonus'])).toEqual(['contact-17', 'about-bonus']);
  });

  it('counts where there is no number, past slugs other titles have', () => {
    expect(slugs(['mail'], ['mail'], ['mail-2'], ['mail', '1'])).toEqual([
      'mail-4',
      'mail-3',
      'mail-2',
      'mail'
    ]);
  });

  it('gives a trailer no slug to take', () => {
    const [episode, trailer] = ownSlugs([
      { episodeSlug: 'hello', episodeNumber: '2' },
      { episodeSlug: 'hello', episodeNumber: undefined, trailer: true as const }
    ]);
    expect(episode!.episodeSlug).toBe('hello');
    expect(trailer!.trailer).toBe(true);
  });
});
