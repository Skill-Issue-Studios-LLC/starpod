import { afterEach, describe, expect, it, vi } from 'vitest';

import { episodeSlugs } from 'starpod/src/lib/episode-slugs';
import { aliasedPage, numberAliases } from 'starpod/src/lib/number-aliases';
import { patchConfig } from 'starpod/src/vercel-md-negotiation.mjs';
import { numberRedirectRoutes } from 'starpod/src/vercel-number-redirects.mjs';

const slugsByAlias = (
  episodes: Array<{ episodeNumber?: string; episodeSlug: string }>
) =>
  [...numberAliases(episodes)].map(([alias, episode]) => [
    alias,
    episode.episodeSlug
  ]);

/** Where the routes send `path`, matched as Vercel does: ignoring case unless told not to. */
function redirect(routes: ReturnType<typeof numberRedirectRoutes>, path: string) {
  for (const { caseSensitive, headers, src, status } of routes) {
    const match = new RegExp(src!, caseSensitive ? '' : 'i').exec(path);
    if (match) {
      return [status, headers!.Location!.replace('$1', match[1]!)];
    }
  }
}

describe('numberAliases', () => {
  it('keeps a shared number, and Bonus, with the oldest episode', () => {
    expect(
      slugsByAlias([
        { episodeNumber: 'Bonus', episodeSlug: 'new-bonus' },
        { episodeNumber: '1', episodeSlug: 'season-two' },
        { episodeNumber: 'Bonus', episodeSlug: 'old-bonus' },
        { episodeNumber: '1', episodeSlug: 'season-one' }
      ])
    ).toEqual([
      ['Bonus', 'old-bonus'],
      ['1', 'season-one']
    ]);
  });

  it("leaves a path that is an episode's own slug to that episode", () => {
    expect(
      slugsByAlias([
        { episodeNumber: '100', episodeSlug: 'the-hundredth' },
        { episodeNumber: '7', episodeSlug: '100' }
      ])
    ).toEqual([['7', '100']]);
  });

  it("leaves Starpod's /404 and the site's own paths alone", () => {
    const episodes = ['404', '43', '42', 'Bonus'].map((episodeNumber) => ({
      episodeNumber,
      episodeSlug: `episode-${episodeNumber}`
    }));
    // On a disk that ignores case, a page at /Bonus would replace /bonus.
    expect([...numberAliases(episodes, ['42', 'bonus']).keys()]).toEqual([
      '43'
    ]);
    expect(
      slugsByAlias([
        { episodeNumber: 'Bonus', episodeSlug: 'the-extra' },
        { episodeNumber: '7', episodeSlug: 'bonus' }
      ])
    ).toEqual([['7', 'bonus']]);
  });

  it('leads each number to its own episode where titles repeat', () => {
    const items = [50, 10].map((itunes_episode) => ({
      title: 'Mail',
      itunes_episode,
      enclosures: [{ url: 'https://show.example/1.mp3' }]
    }));
    const slugs = episodeSlugs(items);
    expect(
      slugsByAlias(
        items.map(({ itunes_episode }, index) => ({
          episodeNumber: `${itunes_episode}`,
          episodeSlug: slugs[index]!
        }))
      )
    ).toEqual([
      ['50', 'mail-50'],
      ['10', 'mail']
    ]);
  });

  it('skips episodes the feed does not number', () => {
    expect(slugsByAlias([{ episodeSlug: 'unnumbered' }])).toEqual([]);
  });
});

describe('aliasedPage', () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([
    ['/', 'https://show.example/the-answer'],
    ['/podcast', 'https://show.example/podcast/the-answer'],
    ['/podcast/', 'https://show.example/podcast/the-answer']
  ])('is the slug under the base %s', (base, page) => {
    vi.stubEnv('BASE_URL', base);
    const at = new URL('https://show.example/podcast/42');
    expect(aliasedPage({ episodeSlug: 'the-answer' }, at).href).toBe(page);
  });
});

describe('numberRedirectRoutes', () => {
  const routes = numberRedirectRoutes([
    ['42', '/the-answer'],
    ['4', '/café']
  ]);

  it('redirects a number and its markdown twin, and nothing else', () => {
    expect(redirect(routes, '/42')).toEqual([307, '/the-answer']);
    expect(redirect(routes, '/42.html.md')).toEqual([
      307,
      '/the-answer.html.md'
    ]);
    expect(redirect(routes, '/421')).toBeUndefined();
    expect(redirect(routes, '/42/more')).toBeUndefined();
  });

  it('encodes the location, a header', () => {
    expect(redirect(routes, '/4')).toEqual([307, '/caf%C3%A9']);
  });

  it("leaves a site's own /bonus page alone", () => {
    const bonus = numberRedirectRoutes([['Bonus', '/the-extra']]);
    expect(redirect(bonus, '/Bonus')).toEqual([307, '/the-extra']);
    expect(redirect(bonus, '/bonus')).toBeUndefined();
  });

  // Vercel gets the built files without the base, so a proxy may strip it.
  it.each(['/podcast', '/podcast/'])(
    'leads to the slug under the base %s, whether or not the request has it',
    (base) => {
      const based = numberRedirectRoutes([['42', '/the-answer']], base);
      expect(redirect(based, '/podcast/42')).toEqual([
        307,
        '/podcast/the-answer'
      ]);
      expect(redirect(based, '/42.html.md')).toEqual([
        307,
        '/podcast/the-answer.html.md'
      ]);
      expect(redirect(based, '/other/42')).toBeUndefined();
    }
  );

  it('goes before markdown negotiation and the filesystem', () => {
    const { config } = patchConfig(
      { routes: [{ handle: 'filesystem' }] },
      ['/the-answer'],
      routes
    );
    const at = (test: (route: (typeof config.routes)[number]) => unknown) =>
      config.routes.findIndex((route) => test(route));

    expect(at((route) => route.status === 307)).toBeLessThan(
      at((route) => route.dest === '/$1.html.md')
    );
    expect(at((route) => route.dest === '/$1.html.md')).toBeLessThan(
      at((route) => route.handle === 'filesystem')
    );
  });
});
