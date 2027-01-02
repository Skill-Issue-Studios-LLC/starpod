import { fileURLToPath } from 'node:url';

import { main as applyMarkdownNegotiation, pagesToMarkdownPaths } from 'starpod/src/vercel-md-negotiation.mjs';

/**
 * Serves a page's markdown twin to a client that asks for `text/markdown`,
 * and stamps `Vary: Accept` on both answers. The work is the generated sites'
 * (packages/starpod/src/vercel-md-negotiation.mjs): it patches the Vercel
 * build output, because Vercel looks at the filesystem before any rewrite in
 * vercel.json, so a prerendered page would be served before one could run.
 *
 * Off Vercel there is no build output to patch and the hook says nothing.
 *
 * `root` is the project directory, for tests; the build finds its own.
 */
export const markdownNegotiation = (root = new URL('.', import.meta.url)) => ({
  name: 'starpod-dev:markdown-negotiation',
  hooks: {
    'astro:build:done': ({ dir, assets }) => {
      const base = fileURLToPath(dir);
      const generated = [...assets.values()].flat().map((url) => fileURLToPath(url).slice(base.length));
      applyMarkdownNegotiation(fileURLToPath(new URL('./.vercel/output', root)), pagesToMarkdownPaths(generated));
    }
  }
});
