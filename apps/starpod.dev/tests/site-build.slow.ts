import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { expect, test } from 'vitest';

import { hue } from '../src/server/model';
import { siteFiles } from '../src/server/site/files';

// The proof that a generated site builds: siteFiles for the fixture show,
// written under .data/ so it resolves astro, the Vercel adapter and the
// workspace starpod from this app's node_modules (not npm), then a real
// `astro build` with the fixture feed served by MSW. Run: pnpm test:site
const fixture = resolve('../../tests/fixture-site');
const out = resolve('.data/site-build');
const accent = hue(160);

test('a generated site builds, themed and noindexed', { timeout: 600_000 }, () => {
  const photos = Object.fromEntries(
    ['ada-host.jpg', 'grace-byte.jpg'].map((name) => [
      name,
      new Uint8Array(readFileSync(join(fixture, 'src/img/people', name)))
    ])
  );
  const files = siteFiles(
    { url: 'https://fixture.starpod.dev' },
    {
      blurb: 'A made-up show for testing Starpod.',
      description: 'The fixture show, built by starpod.dev.',
      hosts: [
        { name: 'Ada Host', bio: 'Hosts the fixture show.', img: 'ada-host.jpg' },
        { name: 'Grace Byte', bio: 'Also hosts it.', img: 'grace-byte.jpg' }
      ],
      platforms: {},
      rssFeed: 'https://feed.fixture.example/show.xml',
      theme: { accent, mode: 'light' },
      analytics: true,
      indexable: false
    },
    photos
  );

  rmSync(out, { recursive: true, force: true });
  for (const { file, data } of files) {
    mkdirSync(dirname(join(out, file)), { recursive: true });
    writeFileSync(join(out, file), data);
  }

  const log = execFileSync(process.execPath, [resolve('node_modules/astro/bin/astro.mjs'), 'build'], {
    cwd: out,
    encoding: 'utf8',
    env: {
      ...process.env,
      ASTRO_TELEMETRY_DISABLED: '1',
      NODE_OPTIONS: `--import ${join(fixture, 'feed/msw.mjs')}`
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
  expect(home).toContain('<meta name="robots" content="noindex">');
  expect(home).toContain('starpod:theme');
});
