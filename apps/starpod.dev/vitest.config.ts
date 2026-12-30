import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // SITE_BUILD=1 (pnpm test:site) runs the slow real build of a generated site instead.
    include: process.env.SITE_BUILD ? ['tests/site-build.slow.ts'] : ['tests/**/*.test.ts'],
    environment: 'node',
    // Vitest empties CSS files otherwise, and each site carries starpod's.
    css: true
  }
});
