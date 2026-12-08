import { readFileSync } from 'node:fs';

import vercel from '@astrojs/vercel';
import { defineConfig } from 'astro/config';
import starpod from 'starpod';

// starpod.dev writes starpod.json and theme.css for each show, and the
// host photos into src/img/people/. The site is built from the feed alone:
// no database, so people come from the feed's podcast:person tags.
const site = JSON.parse(readFileSync(new URL('./starpod.json', import.meta.url), 'utf8'));

export default defineConfig({
  output: 'static',
  site: site.url,
  adapter: vercel({
    imageService: true,
    imagesConfig: {
      formats: ['image/avif'],
      remotePatterns: [{ protocol: 'https' }, { protocol: 'http' }],
      sizes: [160, 320, 640, 960, 1280, 1920]
    },
    webAnalytics: { enabled: site.analytics }
  }),
  integrations: [starpod(site.config, { database: false, customCss: ['./theme.css'] })]
});
