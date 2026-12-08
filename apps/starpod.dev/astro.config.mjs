import preact from '@astrojs/preact';
import vercel from '@astrojs/vercel';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'astro/config';

// The landing page is prerendered; sign-in, the app and the API opt out
// with `export const prerender = false`.
export default defineConfig({
  output: 'static',
  adapter: vercel(),
  site: 'https://starpod.dev',
  integrations: [preact()],
  vite: {
    plugins: [tailwindcss()],
    // .data holds the local database, fake platform state and test builds.
    server: { watch: { ignored: ['**/.data/**'] } }
  }
});
