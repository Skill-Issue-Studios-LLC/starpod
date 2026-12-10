import { expect, test } from 'vitest';

import { hue, type ShowSettings } from '../src/server/model';
import { siteFiles } from '../src/server/site/files';
import { themeCss } from '../src/server/site/theme';

const settings: ShowSettings = {
  blurb: 'A show.',
  description: 'About the show.',
  people: [{ id: 'ada', name: 'Ada', bio: '', photo: 'ada.jpg', hosting: {}, exceptions: {} }],
  sponsors: [],
  platforms: {},
  rssFeed: 'https://example.com/feed.xml',
  theme: { accent: hue(70), mode: 'dark' },
  analytics: false,
  indexable: false
};

test('a site is the template plus its config, theme and photos', () => {
  const photo = new Uint8Array([1, 2, 3]);
  const files = siteFiles(
    { url: 'https://show.starpod.dev', dashboard: 'http://localhost:4335' },
    settings,
    { 'ada.jpg': photo },
    [{ id: 'ep-1', title: 'One', published: 1, people: [] }]
  );
  const byName = new Map(files.map(({ file, data }) => [file, data]));

  expect([...byName.keys()].sort()).toEqual([
    'astro.config.mjs',
    'cast.json',
    'package.json',
    'src/content.config.ts',
    'src/img/people/ada.jpg',
    'src/middleware.ts',
    'starpod.json',
    'theme.css'
  ]);
  expect(JSON.parse(byName.get('starpod.json') as string)).toEqual({
    url: 'https://show.starpod.dev',
    dashboard: 'http://localhost:4335',
    analytics: false,
    indexable: false,
    config: {
      blurb: 'A show.',
      description: 'About the show.',
      hosts: [{ name: 'Ada', bio: '', img: 'ada.jpg' }],
      platforms: {},
      rssFeed: 'https://example.com/feed.xml'
    }
  });
  expect(JSON.parse(byName.get('cast.json') as string)).toEqual({
    people: [{ id: 'ada', name: 'Ada', img: 'ada.jpg' }],
    appearances: [{ episode: 'ep-1', personId: 'ada', isHost: true }],
    sponsors: [],
    sponsorships: []
  });
  expect(byName.get('theme.css')).toBe(themeCss(settings.theme));
  expect(byName.get('src/img/people/ada.jpg')).toBe(photo);
});

test('a site that would not build is refused before it deploys', () => {
  expect(() => siteFiles({ url: 'https://show.starpod.dev' }, { ...settings, people: [] }, {}, [])).toThrow(
    /add at least one host/
  );
});

test('the theme forces a mode or follows the visitor', () => {
  const dark = themeCss({ accent: hue(70), mode: 'dark' });
  expect(dark).toContain('color-scheme: dark');
  expect(dark).toContain('--accent: oklch(78% 0.15 70)');
  expect(dark).not.toContain('@media');

  const light = themeCss({ accent: hue(160), mode: 'light' });
  expect(light).toContain('--accent: oklch(62% 0.15 160)');
  expect(light).toContain('color-scheme: light');

  const system = themeCss({ accent: hue(355), mode: 'system' });
  expect(system).toMatch(/^:root \{[^}]*color-scheme: light[^}]*\}\s*@media \(prefers-color-scheme: dark\) \{\s*:root \{[^}]*color-scheme: dark/);
  // Hues wrap around the circle.
  expect(system).toContain('--accent-ink: oklch(45% 0.12 0)');
  expect(system).not.toMatch(/#[0-9a-f]{3,6}\b|rgb\(/i);
});
