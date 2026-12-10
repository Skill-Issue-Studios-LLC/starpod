import { readFileSync } from 'node:fs';

import vercel from '@astrojs/vercel';
import { defineConfig } from 'astro/config';
import starpod from 'starpod';

// starpod.dev writes starpod.json, cast.json (each episode's people and
// sponsors) and theme.css for each show, and the hosts' photos into
// src/img/people/. There is no database: cast.json takes its place.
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
  integrations: [starpod(site.config, { cast: './cast.json', customCss: ['./theme.css'] })]
});
