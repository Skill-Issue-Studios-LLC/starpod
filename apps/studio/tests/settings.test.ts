import { expect, test } from 'vitest';

import { changes } from '../src/lib/changes';
import { artworkHues, contrast, parseOklch, rgbToOklch } from '../src/lib/color';
import { appleIdFrom, draftProblems, iconFor, urlProblem, withPlatform } from '../src/lib/fields';
import { slugify, slugProblem } from '../src/lib/slug';
import { hue, type ShowSettings } from '../src/server/model';
import { schemes } from '../src/server/site/theme';

const draft: ShowSettings = {
  blurb: 'Tea, slowly.',
  description: 'Two friends talk tea.',
  people: [
    { id: 'mo', name: 'Mo', bio: '', photo: 'mo.jpg', hosting: {}, exceptions: {} },
    { id: 'pat', name: 'Pat', bio: '', photo: 'pat.jpg', hosting: {}, exceptions: {} }
  ],
  sponsors: [],
  platforms: {},
  rssFeed: 'https://example.com/feed.xml',
  theme: { accent: hue(292), mode: 'system' },
  analytics: true,
};

test('a title suggests an address', () => {
  expect(slugify('The Fixture Show')).toBe('fixture-show');
  expect(slugify('Tea & Code!')).toBe('tea-and-code');
  expect(slugify('Café Crème — Épisodes')).toBe('cafe-creme-episodes');
  expect(slugify('x'.repeat(60))).toHaveLength(40);
});

test('an address must be usable as a subdomain', () => {
  expect(slugProblem('fixture-show')).toBeNull();
  expect(slugProblem('ab')).toMatch(/at least 3/);
  expect(slugProblem('Fixture')).toMatch(/lowercase/);
  expect(slugProblem('-show')).toMatch(/Start and end/);
  expect(slugProblem('tea--code')).toMatch(/one hyphen/);
  expect(slugProblem('www')).toMatch(/reserved/);
});

test('an address a visitor would take for Starpod’s own is reserved', () => {
  for (const slug of ['studio', 'login', 'sign-in', 'auth', 'account', 'billing', 'checkout', 'security', 'postmaster']) {
    expect(slugProblem(slug), slug).toMatch(/reserved/);
  }
  // Only the whole address: a show may have the word in its name.
  expect(slugProblem('studio-sessions')).toBeNull();
  expect(slugProblem('the-billing-podcast')).toBeNull();
});

const pixels = (...colors: Array<[number, number, number, number]>) =>
  colors.flatMap(([r, g, b, count]) => Array.from({ length: count }, () => [r, g, b, 255]).flat());

test('artwork hues come strongest first and skip grays', () => {
  const orange = rgbToOklch(230, 120, 30).h;
  const teal = rgbToOklch(20, 150, 150).h;
  const hues = artworkHues(
    pixels([230, 120, 30, 60], [20, 150, 150, 30], [128, 128, 128, 500], [0, 0, 0, 500])
  );
  expect(hues).toHaveLength(2);
  expect(hues[0]).toBeCloseTo(orange, -1);
  expect(hues[1]).toBeCloseTo(teal, -1);
});

test('near hues merge and a gray image has none', () => {
  expect(artworkHues(pixels([230, 120, 30, 50], [235, 130, 35, 50]))).toHaveLength(1);
  expect(artworkHues(pixels([40, 40, 40, 10], [200, 200, 200, 10]))).toEqual([]);
});

test('contrast matches WCAG at the ends and the theme keeps links readable', () => {
  const black = rgbToOklch(0, 0, 0);
  const white = rgbToOklch(255, 255, 255);
  expect(contrast(black, white)).toBeCloseTo(21, 0);
  for (const h of [0, 60, 120, 180, 240, 300]) {
    for (const scheme of [schemes.light(h), schemes.dark(h)]) {
      const ratio = contrast(parseOklch(scheme['--accent-ink']), parseOklch(scheme['--surface']));
      expect(ratio).toBeGreaterThan(4.5);
    }
  }
});

test('a link picks its icon from its address', () => {
  expect(iconFor('https://www.patreon.com/show')).toBe('heart');
  expect(iconFor('https://show.myshopify.com/shop')).toBe('store');
  expect(iconFor('https://merch.show.fm')).toBe('store');
  expect(iconFor('https://show.fm/sponsors')).toBe('sponsor');
  expect(iconFor('/about')).toBe('link');
  expect(iconFor('https://bsky.app/profile/show')).toBe('external');
});

test('Apple links give their id, and bad addresses say why', () => {
  expect(appleIdFrom('https://podcasts.apple.com/us/podcast/tea/id1234567')).toBe('1234567');
  expect(appleIdFrom('https://example.com/id12')).toBeUndefined();
  expect(urlProblem('')).toBeNull();
  expect(urlProblem('https://open.spotify.com/show/1')).toBeNull();
  expect(urlProblem('spotify.com/show')).toMatch(/https/);
  expect(urlProblem('ftp://example.com')).toMatch(/https/);
});

test('draft problems name the field to fix', () => {
  expect(draftProblems(draft)).toEqual([]);
  const broken: ShowSettings = {
    ...draft,
    blurb: ' ',
    platforms: { spotify: 'spotify' },
    people: [{ ...draft.people[0], name: '', website: 'nope' }],
    links: [{ label: 'Store', href: '' }]
  };
  expect(draftProblems(broken).map((p) => p.field)).toEqual([
    'blurb',
    'spotify',
    'people.mo.name',
    'people.mo.website',
    'links.0'
  ]);
  // A path on the site is a fine link; a feed needs a web address.
  expect(draftProblems({ ...draft, links: [{ label: 'About', href: '/about' }] })).toEqual([]);
  expect(draftProblems({ ...draft, rssFeed: 'not a url' }).map((p) => p.field)).toEqual(['rssFeed']);
  const acme = { id: 'acme', name: 'Acme', url: 'https://acme.example', logo: null, episodes: ['e1'], links: { e1: 'nope' } };
  const sponsored = { ...draft, sponsors: [acme] };
  expect(draftProblems(sponsored).map((p) => p.field)).toEqual(['sponsors.acme.links.e1']);
  // It names the episode, and one that has left the feed stops nothing.
  const listed = (id: string) => [{ id, title: 'Oolong', published: 0, people: [] }];
  expect(draftProblems(sponsored, listed('e1'))[0]?.message).toContain('Acme’s link on “Oolong”');
  expect(draftProblems(sponsored, listed('e2'))).toEqual([]);
});

test('changes are listed in the settings page’s words', () => {
  expect(changes(draft, draft)).toEqual([]);
  const after: ShowSettings = {
    ...draft,
    blurb: 'Tea, quickly.',
    theme: { accent: hue(40), mode: 'dark' },
    platforms: { spotify: 'https://open.spotify.com/show/1' },
    people: [
      { ...draft.people[1], bio: 'Brews.' },
      { id: 'sam', name: 'Sam', bio: '', photo: null, hosting: {}, exceptions: {} }
    ],
    links: [{ label: 'Store', href: 'https://store.example.com' }],
  };
  expect(changes(draft, after)).toEqual([
    'Tagline',
    'Accent color',
    'Light or dark',
    'Spotify link',
    'Pat’s bio',
    'Added Sam',
    'Removed Mo',
    'Navigation links'
  ]);
  const reordered = { ...draft, people: [...draft.people].reverse() };
  expect(changes(draft, reordered)).toEqual(['Order of people']);
  const acme = { id: 'acme', name: 'Acme', url: 'https://acme.example', logo: null, episodes: ['e1', 'e2'] };
  const linked = { ...acme, links: { e1: 'https://acme.example/1', e2: 'https://acme.example/2' } };
  const sponsored = (sponsor: ShowSettings['sponsors'][number]) => ({ ...draft, sponsors: [sponsor] });
  expect(changes(sponsored(acme), sponsored(linked))).toEqual(['Acme’s links on episodes']);
  const { e1, e2 } = linked.links;
  expect(changes(sponsored(linked), sponsored({ ...linked, links: { e2, e1 } }))).toEqual([]);
});

test('Overcast follows Apple until you set your own', () => {
  const apple = 'https://podcasts.apple.com/us/podcast/tea/id111';
  const first = withPlatform(draft, 'apple', apple);
  expect(first.platforms).toEqual({ apple, appleIdNumber: '111', overcast: 'https://overcast.fm/itunes111' });
  const moved = withPlatform(first, 'apple', apple.replace('111', '222'));
  expect(moved.platforms.overcast).toBe('https://overcast.fm/itunes222');
  const own = withPlatform(moved, 'overcast', 'https://overcast.fm/+abc');
  expect(withPlatform(own, 'apple', apple).platforms.overcast).toBe('https://overcast.fm/+abc');
  expect(withPlatform(first, 'apple', '').platforms).toEqual({
    apple: undefined,
    appleIdNumber: undefined,
    overcast: undefined
  });
});
