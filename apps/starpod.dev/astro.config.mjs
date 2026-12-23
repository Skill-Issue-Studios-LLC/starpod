import process from 'node:process';

import preact from '@astrojs/preact';
import vercel from '@astrojs/vercel';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'astro/config';

import { assertProductionEnv } from './src/server/platform/production-env.ts';

// A production build fails here rather than ship a site that runs on fakes.
assertProductionEnv(process.env);

// The landing page is prerendered; sign-in, the app and the API opt out
// with `export const prerender = false`.
export default defineConfig({
  output: 'static',
  adapter: vercel(),
  site: 'https://starpod.dev',
  // One address per page, as the canonical links and sitemap name it; the
  // adapter has Vercel redirect the slashed form.
  trailingSlash: 'never',
  redirects: {
    '/pricing': '/#pricing',
    '/docs': 'https://github.com/Skill-Issue-Studios-LLC/starpod#readme'
  },
  integrations: [preact()],
  vite: {
    plugins: [tailwindcss()],
    // .data holds the local database, fake platform state and test builds.
    server: { watch: { ignored: ['**/.data/**'] } }
  }
});
