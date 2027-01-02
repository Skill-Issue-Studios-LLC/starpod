import process from 'node:process';

import preact from '@astrojs/preact';
import vercel from '@astrojs/vercel';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'astro/config';

import { markdownNegotiation } from './md-negotiation.mjs';
import { assertProductionEnv } from './src/server/platform/production-env.ts';

// A production build fails here rather than ship a site that runs on fakes.
assertProductionEnv(process.env);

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
    plugins: [tailwindcss()],
    // Bundled into the server's own files: left in node_modules, Node reads
    // hundreds of small files for them each time a function starts.
    ssr: { noExternal: [/^(@?better-auth|drizzle-orm)(\/|$)/] },
    // .data holds the local database, fake platform state and test builds.
    server: { watch: { ignored: ['**/.data/**'] } }
  }
});
