import { readdirSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

import { expect, test } from 'vitest';

import { hue, type ShowSettings } from '../src/server/model';
import { siteFiles } from '../src/server/site/files';
import { themeCss } from '../src/server/site/theme';

const settings: ShowSettings = {
  blurb: 'A show.',
  description: 'About the show.',
  people: [{ id: 'ada', name: 'Ada', bio: '', photo: 'https://blob.example/ada.jpg', hosting: {}, exceptions: {} }],
  sponsors: [],
  platforms: {},
  rssFeed: 'https://example.com/feed.xml',
  theme: { accent: hue(70), mode: 'dark' },
  analytics: false,
};

test('a site is the template and starpod, plus its config, cast and theme', () => {
  const files = siteFiles(
    { url: 'https://show.starpod.studio', dashboard: 'http://localhost:4335' },
    settings,
    [{ id: 'ep-1', title: 'One', published: 1, people: [] }]
  );
  const byName = new Map(files.map(({ file, data }) => [file, data]));

  expect([...byName.keys()].filter((file) => !file.startsWith('starpod/')).sort()).toEqual([
    'astro.config.mjs',
    'cast.json',
    'package.json',
    'preview-bridge.mjs',
    'src/content.config.ts',
    'starpod.json',
    'theme.css'
  ]);
  expect(JSON.parse(byName.get('starpod.json') as string)).toEqual({
    url: 'https://show.starpod.studio',
    dashboard: 'http://localhost:4335',
    analytics: false,
    config: {
      blurb: 'A show.',
      description: 'About the show.',
      hosts: [{ name: 'Ada', bio: '', img: 'https://blob.example/ada.jpg' }],
      platforms: {},
      rssFeed: 'https://example.com/feed.xml',
      credit: true
    }
  });
  expect(JSON.parse(byName.get('cast.json') as string)).toEqual({
    people: [{ id: 'ada', name: 'Ada', img: 'https://blob.example/ada.jpg' }],
    appearances: [{ episode: 'ep-1', personId: 'ada', isHost: true }],
    sponsors: [],
    sponsorships: []
  });
  expect(byName.get('theme.css')).toBe(themeCss(settings.theme));
});

test('a site builds with the starpod in this repo', () => {
  const files = siteFiles({ url: 'https://show.starpod.studio' }, settings, []);
  const dataOf = (name: string) => files.find(({ file }) => file === name)?.data as string;
  const root = resolve('../../packages/starpod');

  expect(JSON.parse(dataOf('package.json')).dependencies.starpod).toBe('file:./starpod');
  const sent = files.filter(({ file }) => file.startsWith('starpod/')).map(({ file }) => file.slice('starpod/'.length));
  const source = readdirSync(join(root, 'src'), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name !== '.DS_Store')
    .map((entry) => relative(root, join(entry.parentPath, entry.name)));
  expect(sent.sort()).toEqual([...source, 'package.json', 'tsconfig.json'].sort());
  // Inlined as text, so a binary file added to starpod would arrive broken.
  for (const file of sent) {
    expect(Buffer.from(dataOf(`starpod/${file}`)).equals(readFileSync(join(root, file))), file).toBe(true);
  }
});

test("a host without an http(s) photo gets Starpod's default avatar", () => {
  for (const photo of [null, 'data:image/png;base64,AAAA']) {
    const files = siteFiles(
      { url: 'https://show.starpod.studio' },
      { ...settings, people: [{ ...settings.people[0], photo }] },
      []
    );
    const site = JSON.parse(files.find(({ file }) => file === 'starpod.json')!.data as string);
    expect(site.config.hosts).toEqual([{ name: 'Ada', bio: '' }]);
  }
});

test("a host's links reach the site only as http(s) addresses", () => {
  const files = siteFiles(
    { url: 'https://show.starpod.studio' },
    {
      ...settings,
      people: [{ ...settings.people[0], photo: null, website: 'javascript:alert(1)', github: 'https://github.com/ada' }]
    },
    []
  );
  const site = JSON.parse(files.find(({ file }) => file === 'starpod.json')!.data as string);
  expect(site.config.hosts).toEqual([{ name: 'Ada', bio: '', github: 'https://github.com/ada' }]);
});

test('a site that would not build is refused before it deploys', () => {
  expect(() => siteFiles({ url: 'https://show.starpod.studio' }, { ...settings, people: [] }, [])).toThrow(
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
