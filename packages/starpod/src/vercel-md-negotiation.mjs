/**
 * Patches `.vercel/output/config.json` after `astro build` so that pages with
 * a prerendered markdown twin (`{path}.html.md`) serve that twin when a client
 * asks for it with `Accept: text/markdown`, per https://acceptmarkdown.com.
 *
 * Both variants of a negotiated URL are stamped with `Vary: Accept` so CDNs
 * never serve a cached HTML response to an agent asking for markdown (or vice
 * versa).
 *
 * This has to happen post-build because Vercel checks the filesystem before
 * applying `vercel.json` rewrites, so an Accept-based rewrite there would
 * never run for prerendered pages. Routes injected before the `filesystem`
 * handler in the Build Output API config do run first.
 *
 * Runs in the integration's `astro:build:done` hook. No-ops when there is no
 * Vercel build output.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const MD_SUFFIX = '.html.md';

// Vercel route `has` condition matching any Accept header that mentions
// text/markdown.
const ACCEPT_MARKDOWN = [
  { type: 'header', key: 'accept', value: '.*text/markdown.*' }
];

// How many slugs to pack into a single route regex alternation.
const CHUNK_SIZE = 50;

/**
 * Derive negotiated URL paths from Astro's generated page pathnames (as given
 * to the `astro:build:done` hook), e.g. 'about.html.md' -> '/about'. The
 * static output directory is not yet populated at hook time.
 */
export function pagesToMarkdownPaths(pathnames) {
  return pathnames
    .map((p) => p.replace(/^\/+/, '').replace(/\/+$/, ''))
    .filter((p) => p.endsWith(MD_SUFFIX))
    .map((p) => '/' + p.slice(0, -MD_SUFFIX.length))
    .sort();
}

export const escapeRegex = (value) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const chunk = (items, size) => {
  const chunks = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
};

/**
 * Build the routes that implement the negotiation for the given markdown
 * paths. Order matters: Vary stamps first (they `continue`), then the
 * Accept-conditional rewrites to the markdown twins.
 */
export function buildNegotiationRoutes(mdPaths) {
  const routes = [];
  const hasHome = mdPaths.includes('/index');
  const slugChunks = chunk(
    mdPaths.filter((p) => p !== '/index').map((p) => escapeRegex(p.slice(1))),
    CHUNK_SIZE
  );

  // Stamp Vary: Accept on every negotiated URL, whichever variant ends up
  // being served.
  if (hasHome) {
    routes.push({ src: '^/$', headers: { vary: 'Accept' }, continue: true });
  }
  for (const slugs of slugChunks) {
    routes.push({
      src: `^/(?:${slugs.join('|')})$`,
      headers: { vary: 'Accept' },
      continue: true
    });
  }

  // Rewrite to the markdown twin when the client asks for markdown.
  if (hasHome) {
    routes.push({
      src: '^/$',
      has: ACCEPT_MARKDOWN,
      dest: '/index.html.md'
    });
  }
  for (const slugs of slugChunks) {
    routes.push({
      src: `^/(${slugs.join('|')})$`,
      has: ACCEPT_MARKDOWN,
      dest: '/$1.html.md'
    });
  }

  return routes;
}

const unexpectedOutput = (missing) =>
  new Error(
    `[starpod] Could not add the markdown pages and episode-number redirects to your Vercel build: .vercel/output/config.json has no ${missing}, so @astrojs/vercel may have changed what it writes.\nUpdate starpod and @astrojs/vercel together and build again. If it still fails, report it at https://github.com/Skill-Issue-Studios-LLC/starpod/issues.`
  );

/**
 * Return a copy of the Vercel Build Output config with the negotiation routes
 * inserted ahead of the `filesystem` handler.
 */
export function patchConfig(config, mdPaths, redirects = []) {
  if (!Array.isArray(config.routes)) {
    throw unexpectedOutput('list of routes');
  }

  // Redirects first: a redirected path has no variants to negotiate.
  const newRoutes = [...redirects, ...buildNegotiationRoutes(mdPaths)];
  if (newRoutes.length === 0) {
    return { config, inserted: 0 };
  }

  const filesystemIndex = config.routes.findIndex(
    (route) => route.handle === 'filesystem'
  );
  if (filesystemIndex === -1) {
    throw unexpectedOutput('"filesystem" route');
  }

  const routes = [
    ...config.routes.slice(0, filesystemIndex),
    ...newRoutes,
    ...config.routes.slice(filesystemIndex)
  ];

  return { config: { ...config, routes }, inserted: newRoutes.length };
}

export function main(outputDir, mdPaths, redirects = []) {
  const configPath = join(outputDir, 'config.json');

  if (!existsSync(configPath)) {
    console.log(
      `[md-negotiation] No Vercel build output at ${outputDir}, skipping`
    );
    return;
  }

  const config = JSON.parse(readFileSync(configPath, 'utf-8'));
  const { config: patched, inserted } = patchConfig(
    config,
    mdPaths,
    redirects
  );

  if (inserted === 0) {
    console.log('[md-negotiation] Nothing to patch');
    return;
  }

  writeFileSync(configPath, JSON.stringify(patched, null, 2));
  console.log(
    `[md-negotiation] Added ${inserted} routes: ${redirects.length} redirects, and markdown negotiation for ${mdPaths.length} pages`
  );
}
