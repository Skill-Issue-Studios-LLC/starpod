// @vitest-environment node
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import type { Plugin } from 'vite';
import starpod from 'starpod';
import type { VercelRoute } from 'starpod/src/vercel-md-negotiation.mjs';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

import siteConfig from '../../starpod.config';

// More numbers than Vercel gets redirects for, newest first.
const EPISODES = 1010;

let root: string;
let routes: Array<VercelRoute>;
let virtualConfig: string;

/** What answers `path` before the built files do, for a client that wants markdown. */
function answer(path: string) {
  for (const route of routes) {
    const flags = route.caseSensitive ? '' : 'i';
    const match = new RegExp(route.src ?? '$^', flags).exec(path);
    if (match && !route.continue) {
      const to = route.headers?.Location ?? route.dest;
      return [route.status, to?.replace('$1', match[1] ?? '')];
    }
  }
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'starpod-build-'));
  const dist = join(root, 'dist');
  await mkdir(join(dist, '_starpod'), { recursive: true });
  await mkdir(join(dist, 'api'));
  await mkdir(join(root, '.vercel/output'), { recursive: true });

  const records = Array.from({ length: EPISODES }, (_, index) => {
    const alias = `${EPISODES - index}`;
    const slug = `episode-${alias}`;
    return { alias, content: slug, slug, title: slug, url: `/${slug}` };
  });
  await writeFile(
    join(dist, '_starpod/search-records.json'),
    JSON.stringify(records)
  );
  // The search palette's episodes, which a build always has.
  await writeFile(join(dist, 'api/palette.json'), '[]');
  const config = join(root, '.vercel/output/config.json');
  await writeFile(config, '{"routes":[{"handle":"filesystem"}]}');

  const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const pages = [{ path: '43', title: 'Forty-three', sections: [] }];
  const hooks = starpod({ ...siteConfig, pages }).hooks as Record<
    string,
    (options: unknown) => unknown
  >;
  let plugins: Array<Plugin> = [];
  await hooks['astro:config:setup']!({
    command: 'build',
    config: { markdown: { processor: {} }, root: pathToFileURL(`${root}/`) },
    injectRoute: vi.fn(),
    updateConfig: ({ vite }: { vite: { plugins: Array<Plugin> } }) => {
      plugins = vite.plugins.flat();
    }
  });
  await hooks['astro:routes:resolved']!({
    routes: [
      { origin: 'project', pathname: '/42', pattern: '/42' },
      { origin: 'project', pattern: '/[page]' },
      { origin: 'external', pathname: '/about', pattern: '/about' }
    ]
  });
  await hooks['astro:config:done']!({
    config: {
      adapter: { name: '@astrojs/vercel' },
      base: '/',
      image: { service: {} }
    },
    logger
  });
  const { load } = plugins.find(({ name }) => name === 'starpod')!;
  virtualConfig = await (
    load as (id: string) => string | Promise<string>
  )('\0virtual:starpod/config');
  await hooks['astro:build:done']!({
    assets: new Map([
      [
        '/[number].html.md',
        records.map(({ alias }) =>
          pathToFileURL(join(dist, `${alias}.html.md`))
        )
      ]
    ]),
    dir: pathToFileURL(`${dist}/`),
    logger,
    pages: []
  });
  routes = JSON.parse(await readFile(config, 'utf8')).routes;
}, 30_000);

afterAll(() => rm(root, { recursive: true, force: true }));

it('redirects the newest numbers and their markdown', () => {
  expect(answer('/1010')).toEqual([307, '/episode-1010']);
  expect(answer('/11.html.md')).toEqual([307, '/episode-11.html.md']);
});

it('gives a number without a redirect its markdown', () => {
  expect(answer('/10')).toEqual([undefined, '/10.html.md']);
});

it("tells the number pages which paths are the site's own, its config's too", () => {
  expect(virtualConfig).toContain('export const sitePaths = ["43","42"];');
});
