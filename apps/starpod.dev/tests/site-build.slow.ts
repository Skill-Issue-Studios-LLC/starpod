import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { expect, test } from 'vitest';

import { parseEpisodes, parseImages } from '../src/server/feed';
import { hue } from '../src/server/model';
import { siteFiles } from '../src/server/site/files';

// The proof that a generated site builds: siteFiles for the fixture show,
// written under .data/ and installed from npm by the template's lockfile, as
// Vercel does, then a real `astro build` with the fixture feed served by MSW.
// It tests the released starpod customers get, not packages/starpod.
// Run: pnpm test:site
const fixture = resolve('../../tests/fixture-site');
const out = resolve('.data/site-build');
const accent = hue(160);
const ART = 'https://art.fixture.example';
const LOGO = `${ART}/episode-plum.png`;
// Storage gives photos as URLs; MSW serves these from the fixture's art.
const PHOTO = `${ART}/grace-host.jpg`;

test('a generated site builds, themed, with the preview bridge', { timeout: 600_000 }, () => {
  // Grace hosted until episode 35, Jane guested on 70, Acme sponsored 70
  // with a logo uploaded to storage, which the build gets as a URL.
  const feed = readFileSync(join(fixture, 'feed/files/feed.xml'), 'utf8');
  const episodes = parseEpisodes(feed);
  const idOf = (number: string) => episodes.find((episode) => episode.number === number)!.id;
  const files = siteFiles(
    { url: 'https://fixture.starpod.studio' },
    {
      blurb: 'A made-up show for testing Starpod.',
      description: 'The fixture show, built by starpod.dev.',
      people: [
        { id: 'ada-host', name: 'Ada Host', bio: 'Hosts the fixture show.', photo: PHOTO, hosting: {}, exceptions: {} },
        {
          id: 'grace-byte',
          name: 'Grace Byte',
          bio: 'Hosted it.',
          photo: `${ART}/person-feed.jpg`,
          hosting: { until: idOf('35') },
          exceptions: {}
        },
        {
          id: 'jane',
          name: 'Jane Guest',
          bio: 'Jane draws maps.',
          photo: null,
          twitter: 'https://x.com/jane',
          exceptions: { [idOf('70')]: 'guest' }
        }
      ],
      sponsors: [
        { id: 'acme', name: 'Acme Hosting', url: 'https://acme.example', logo: LOGO, episodes: [idOf('70')] }
      ],
      platforms: {},
      rssFeed: 'https://feed.fixture.example/show.xml',
      theme: { accent, mode: 'light' },
      analytics: true,
    },
    episodes,
    parseImages(feed)
  );

  rmSync(out, { recursive: true, force: true });
  for (const { file, data } of files) {
    mkdirSync(dirname(join(out, file)), { recursive: true });
    writeFileSync(join(out, file), data);
  }

  execFileSync('pnpm', ['install', '--frozen-lockfile', '--ignore-workspace'], { cwd: out, stdio: 'inherit' });
  const log = execFileSync(process.execPath, [join(out, 'node_modules/astro/bin/astro.mjs'), 'build'], {
    cwd: out,
    encoding: 'utf8',
    env: {
      ...process.env,
      ASTRO_TELEMETRY_DISABLED: '1',
      NODE_OPTIONS: `--import ${pathToFileURL(join(fixture, 'feed/msw.mjs'))}`
    }
  });
  console.log(log.split('\n').slice(-15).join('\n'));

  const statics = join(out, '.vercel/output/static');
  const css = readdirSync(join(statics, '_astro'))
    .filter((name) => name.endsWith('.css'))
    .map((name) => readFileSync(join(statics, '_astro', name), 'utf8'))
    .join('\n');
  // The minifier writes 0.15 as .15. The theme must follow Starpod's own
  // accent so it wins the cascade.
  const themed = css.search(/--accent:\s*oklch\(62% 0?\.15 160\)/);
  console.log(`theme accent at ${themed}, Starpod's at ${css.indexOf('--accent:var(--iris-500)')}`);
  expect(themed).toBeGreaterThan(css.indexOf('--accent:var(--iris-500)'));
  expect(css.indexOf('--accent:var(--iris-500)')).toBeGreaterThan(-1);

  const home = readFileSync(join(statics, 'index.html'), 'utf8');
  expect(home).not.toContain('noindex');
  expect(home).toContain('starpod:theme');
  // Vercel's image service is asked only for files the site has, and is told
  // to load nothing from elsewhere.
  const { images } = JSON.parse(readFileSync(join(out, '.vercel/output/config.json'), 'utf8'));
  expect(images).toMatchObject({ domains: [], remotePatterns: [] });
  const asked = readdirSync(statics, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.html'))
    .flatMap((name) => [...readFileSync(join(statics, name), 'utf8').matchAll(/_vercel\/image\?url=([^&"\s]+)/g)])
    .map(([, url]) => decodeURIComponent(url!));
  expect(asked.length).toBeGreaterThan(0);
  expect([...new Set(asked)].filter((url) => !existsSync(join(statics, url)))).toEqual([]);
  // The host's photo is one of them.
  expect(home).not.toContain(encodeURIComponent(PHOTO));
  expect(home).not.toContain(PHOTO);

  // Each episode's people and sponsors come from cast.json. (The search
  // dialog on every page lists everyone, so it is left out.)
  const html = (path: string) => readFileSync(join(statics, path, 'index.html'), 'utf8');
  // An episode's number is a redirect to its page.
  const page = (number: string) =>
    html(html(number).match(/content="0;url=([^"]+)"/)![1]!).replace(/<astro-island[^>]*SearchDialog[^>]*>/, '');
  expect(page('70')).toContain('Jane Guest');
  expect(page('70')).toContain('Acme Hosting');
  expect(page('70')).toContain(`src="${LOGO}"`);
  expect(page('20')).toContain('Grace Byte');
  expect(page('20')).not.toContain('Acme Hosting');
  expect(page('40')).not.toContain('Grace Byte');
  // A guest on one episode, with a bio and a link but no photo, has a page.
  expect(page('70')).toContain('href="/people/jane"');
  expect(html('people/jane')).toContain('Jane draws maps.');
  expect(html('people/jane')).toContain('href="https://x.com/jane"');
});
