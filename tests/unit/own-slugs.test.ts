import { describe, expect, it } from 'vitest';

import { numberAliases } from 'starpod/src/lib/number-aliases';
import { ownSlugs } from 'starpod/src/lib/rss';

const slugs = (...episodes: Array<[slug: string, number?: string]>) =>
  ownSlugs(episodes.map(([episodeSlug, episodeNumber]) => ({ episodeSlug, episodeNumber })));

describe('ownSlugs', () => {
  it('leaves slugs that differ as they are', () => {
    expect(slugs(['b', '2'], ['a', '1']).map((e) => e.episodeSlug)).toEqual(['b', 'a']);
  });

  it('keeps the oldest of a repeated title at its link, and each number at its episode', () => {
    const episodes = slugs(['mail', '50'], ['other', '49'], ['mail', '30'], ['mail', '10']);
    expect(episodes.map((e) => e.episodeSlug)).toEqual(['mail-50', 'other', 'mail-30', 'mail']);
    expect(numberAliases(episodes).get('50')?.episodeSlug).toBe('mail-50');
  });

  it("moves a title off one of Starpod's own pages", () => {
    expect(slugs(['contact', '17'], ['people', 'Bonus']).map((e) => e.episodeSlug)).toEqual([
      'contact-17',
      'people-bonus'
    ]);
  });

  it('counts where there is no number, past slugs other titles have', () => {
    const episodes = slugs(['mail'], ['mail'], ['mail-2'], ['mail', '1']);
    expect(episodes.map((e) => e.episodeSlug)).toEqual(['mail-4', 'mail-3', 'mail-2', 'mail']);
  });

  it('gives a trailer no slug to take', () => {
    const [trailer, episode] = ownSlugs([
      { episodeSlug: 'hello', episodeNumber: undefined, trailer: true as const },
      { episodeSlug: 'hello', episodeNumber: '1' }
    ]);
    expect(episode!.episodeSlug).toBe('hello');
    expect(trailer!.trailer).toBe(true);
  });
});
