import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import vercel from '@astrojs/vercel';
import { defineConfig } from 'astro/config';
import starpod from 'starpod';
import { castFile } from 'starpod/cast';

import { previewBridge } from './preview-bridge.mjs';
// Studio's own, sent along with these files.
import { fetchPublic } from './public-fetch.ts';
import { storedImages } from './stored-images.mjs';

// starpod.dev writes starpod.json, cast.json (each episode's people and
// sponsors) and theme.css for each show. Photos are URLs in storage. There
// is no database: cast.json takes its place.
const site = JSON.parse(readFileSync(new URL('./starpod.json', import.meta.url), 'utf8'));

export default defineConfig({
  output: 'static',
  site: site.url,
  adapter: vercel({
    imageService: true,
    imagesConfig: {
      formats: ['image/avif'],
      // The images are stored with the site, so Vercel loads none from elsewhere.
      domains: [],
      remotePatterns: [],
      sizes: [160, 320, 480, 640, 960, 1280, 1920]
    },
    webAnalytics: { enabled: site.analytics }
  }),
  // Starpod adds Speed Insights to every site on Vercel. Its paid plan is
  // charged by the project, and here each show is one, so shows go without.
  vite: {
    resolve: {
      alias: { '@vercel/speed-insights/astro': fileURLToPath(new URL('./no-speed-insights.astro', import.meta.url)) }
    }
  },
  integrations: [
    starpod({
      ...site.config,
      cast: castFile('./cast.json'),
      customCss: ['./theme.css'],
      head: [{ tag: 'script', content: previewBridge(site.dashboard) }]
    }),
    storedImages({ urls: site.images, fetchImage: fetchPublic })
  ]
});
