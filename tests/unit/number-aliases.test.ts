import { describe, expect, it } from 'vitest';

import { numberAliases } from 'starpod/src/lib/number-aliases';
import { patchConfig } from 'starpod/src/vercel-md-negotiation.mjs';
import { numberRedirectRoutes } from 'starpod/src/vercel-number-redirects.mjs';

const slugsByAlias = (
  episodes: Array<{ episodeNumber: string; episodeSlug: string }>
) =>
  [...numberAliases(episodes)].map(([alias, episode]) => [
    alias,
    episode.episodeSlug
  ]);

/** Where the routes send `path`, as Vercel applies a route's captures. */
function redirect(routes: ReturnType<typeof numberRedirectRoutes>, path: string) {
  for (const { headers, src, status } of routes) {
    const match = new RegExp(src!).exec(path);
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

  it('skips episodes the feed does not number', () => {
    expect(
      slugsByAlias([{ episodeNumber: 'undefined', episodeSlug: 'unnumbered' }])
    ).toEqual([]);
  });
});

describe('numberRedirectRoutes', () => {
  const routes = numberRedirectRoutes([
    ['42', '/the-answer'],
    ['4', '/café']
  ]);

  it('redirects a number and its markdown twin, and nothing else', () => {
    expect(redirect(routes, '/42')).toEqual([308, '/the-answer']);
    expect(redirect(routes, '/42.html.md')).toEqual([
      308,
      '/the-answer.html.md'
    ]);
    expect(redirect(routes, '/421')).toBeUndefined();
    expect(redirect(routes, '/42/more')).toBeUndefined();
  });

  it('encodes the location, a header', () => {
    expect(redirect(routes, '/4')).toEqual([308, '/caf%C3%A9']);
  });

  it('goes before markdown negotiation and the filesystem', () => {
    const { config } = patchConfig(
      { routes: [{ handle: 'filesystem' }] },
      ['/the-answer'],
      routes
    );
    const at = (test: (route: (typeof config.routes)[number]) => unknown) =>
      config.routes.findIndex((route) => test(route));

    expect(at((route) => route.status === 308)).toBeLessThan(
      at((route) => route.dest === '/$1.html.md')
    );
    expect(at((route) => route.dest === '/$1.html.md')).toBeLessThan(
      at((route) => route.handle === 'filesystem')
    );
  });
});
