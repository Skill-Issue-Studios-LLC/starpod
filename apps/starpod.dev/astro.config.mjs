import process from 'node:process';

import preact from '@astrojs/preact';
import vercel from '@astrojs/vercel';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'astro/config';

import { markdownNegotiation } from './md-negotiation.mjs';
import { assertProductionEnv } from './src/server/platform/production-env.ts';

// A production build fails here rather than ship a site that runs on fakes.
assertProductionEnv(process.env);

/**
 * Puts the libraries that every signed-in request loads in the server's own
 * files. Left in node_modules, Node finds and reads hundreds of small files for
 * them each time a function starts, which was most of the wait for its first page.
 */
const bundledLibraries = {
  name: 'bundled-libraries',
  apply: 'build',
  configEnvironment: (name) =>
    name === 'ssr' ? { resolve: { noExternal: [/^(@?better-auth|drizzle-orm)(\/|$)/] } } : undefined
};

// The landing page is prerendered; sign-in, the app and the API opt out
// with `export const prerender = false`.
export default defineConfig({
  output: 'static',
  // The hourly pass and what follows a billing event (waitUntil) each send
  // whole sites, up to two minutes apiece. A function cut off midway keeps the
  // show's lock and its pending build until those lapse.
  adapter: vercel({ maxDuration: 300 }),
  site: 'https://starpod.studio',
  // One address per page, as the canonical links and sitemap name it; the
  // adapter has Vercel redirect the slashed form.
  trailingSlash: 'never',
  redirects: {
    '/pricing': '/#pricing',
    '/docs': 'https://github.com/Skill-Issue-Studios-LLC/starpod#readme'
  },
  integrations: [preact(), markdownNegotiation()],
  vite: {
    plugins: [tailwindcss(), bundledLibraries],
    // .data holds the local database, fake platform state and test builds.
    server: { watch: { ignored: ['**/.data/**'] } }
  }
});
