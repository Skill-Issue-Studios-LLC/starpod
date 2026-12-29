// The build has to leave Vercel serving a page's markdown twin to a client
// that asks for markdown. The rewriting itself is the generated sites'
// (tests/unit/vercel-md-negotiation.test.ts in the root); this is about
// starpod.dev handing it the right pages and the right place to write.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { describe, expect, test } from 'vitest';

import { markdownNegotiation } from '../md-negotiation.mjs';

type Route = { src: string; dest?: string; headers?: Record<string, string>; has?: unknown[]; continue?: true };

/** Runs the build hook over a project whose build emitted `pages`. */
function built(pages: string[]): Route[] {
  const root = mkdtempSync(join(tmpdir(), 'starpod-dev-build-'));
  mkdirSync(join(root, '.vercel/output'), { recursive: true });
  writeFileSync(join(root, '.vercel/output/config.json'), JSON.stringify({ routes: [{ handle: 'filesystem' }] }));
  const dir = pathToFileURL(join(root, 'dist/'));
  const assets = new Map([['pages', pages.map((page) => new URL(page, dir))]]);
  const integration = markdownNegotiation(pathToFileURL(`${root}/`));
  integration.hooks['astro:build:done']({ dir, assets });
  return JSON.parse(readFileSync(join(root, '.vercel/output/config.json'), 'utf8')).routes;
}

const forMarkdown = (route: Route) =>
  (route.has as { key: string; value: string }[] | undefined)?.some(
    (condition) => condition.key === 'accept' && condition.value.includes('text/markdown')
  ) === true;

describe('a page with a markdown twin', () => {
  const routes = built(['index.html', 'index.html.md', 'agents/index.html', 'agents.html.md', 'privacy/index.html']);

  test('answers a markdown client with the twin', () => {
    const rewrites = routes.filter(forMarkdown);
    expect(rewrites).toContainEqual(expect.objectContaining({ src: '^/$', dest: '/index.html.md' }));
    expect(rewrites).toContainEqual(expect.objectContaining({ src: '^/(agents)$', dest: '/$1.html.md' }));
  });

  test('says Accept is what the answer depends on, whichever answer it is', () => {
    const vary = routes.filter((route) => route.headers?.vary === 'Accept');
    expect(vary.map((route) => route.src)).toEqual(['^/$', '^/(?:agents)$']);
    for (const route of vary) expect(route.continue).toBe(true);
  });

  test('is served before the filesystem, or Vercel would answer with the page first', () => {
    const handle = routes.findIndex((route) => (route as { handle?: string }).handle === 'filesystem');
    expect(routes.filter(forMarkdown).every((route) => routes.indexOf(route) < handle)).toBe(true);
  });

  test('leaves a page without a twin alone', () => {
    expect(JSON.stringify(routes)).not.toContain('privacy');
  });
});

test('a build with no markdown pages changes nothing', () => {
  expect(built(['index.html'])).toEqual([{ handle: 'filesystem' }]);
});
