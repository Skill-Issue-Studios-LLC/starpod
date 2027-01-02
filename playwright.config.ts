import { defineConfig, devices } from '@playwright/test';

import { e2eServer } from './tests/e2e/server';

// The suite runs against the fixture site in tests/fixture-site, a small
// made-up show whose feed and media are answered from tests/fixture-site/feed
// (by MSW in the build, and by tests/e2e/fixture.ts in the browser), never the
// network.
//
// CI's build job leaves the built site in tests/fixture-site/dist. Locally the
// suite builds it first; E2E_DEV=1 runs the dev server instead, for
// iterating. --ignore-lock keeps the dev server in the foreground, where
// Playwright can own it: Astro 7 backgrounds `astro dev` when an AI agent
// runs it.
const { baseURL, webServer } = e2eServer(import.meta.dirname, (port) =>
  process.env.E2E_DEV
    ? `pnpm dev --port ${port} --ignore-lock`
    : `${process.env.CI ? '' : 'pnpm build:site && '}PORT=${port} pnpm start`
);

export default defineConfig({
  testDir: './tests/e2e',
  globalSetup: './tests/e2e/warm-up.ts',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  /* CI runs one browser per job; two workers fit its four cores beside the
     servers. */
  workers: process.env.CI ? 2 : undefined,
  reporter: 'html',
  use: {
    baseURL,

    trace: 'on-first-retry'
  },

  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] }
    },

    {
      name: 'firefox',
      use: { ...devices['Desktop Firefox'] }
    },

    {
      name: 'webkit',
      use: { ...devices['Desktop Safari'] }
    }
  ],

  webServer: {
    ...webServer,
    cwd: 'tests/fixture-site',
    timeout: 180 * 1000
  }
});
