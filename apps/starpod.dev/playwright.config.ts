import { defineConfig } from '@playwright/test';

import { e2eServer } from '../../tests/e2e/server';

const { baseURL, webServer } = e2eServer(
  import.meta.dirname,
  (port) => `pnpm db:migrate && pnpm exec astro dev --port ${port} --ignore-lock`
);

// Runs on the fake platform (no provider keys in the environment).
export default defineConfig({
  testDir: 'e2e',
  // One astro dev server serves every test; in parallel its compiles starve
  // the long flows past their timeout.
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  // CI uploads playwright-report/ when the job fails.
  reporter: process.env.CI ? [['dot'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL,
    channel: 'chrome',
    trace: 'retain-on-failure',
    // Smooth scrolling moves the page from under a click, and each retry starts it again.
    contextOptions: { reducedMotion: 'reduce' }
  },
  webServer: {
    ...webServer,
    // The specs serve their feed from 127.0.0.1 (e2e/fixture.ts).
    env: { FETCH_PRIVATE_ADDRESSES: '1' }
  }
});
