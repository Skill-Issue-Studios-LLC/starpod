import tailwindcss from '@tailwindcss/vite';
import { defineConfig } from 'astro/config';

// The starpod.dev marketing page: one static page, no adapter.
export default defineConfig({
  output: 'static',
  site: 'https://starpod.dev',
  vite: {
    plugins: [tailwindcss()]
  }
});
