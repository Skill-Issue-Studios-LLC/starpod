import { defineConfig } from '@playwright/test';

const port = Number(process.env.E2E_PORT ?? 4330);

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
  use: { baseURL: `http://localhost:${port}`, channel: 'chrome', trace: 'retain-on-failure' },
  webServer: {
    command: `pnpm db:migrate && pnpm exec astro dev --port ${port} --ignore-lock`,
    url: `http://localhost:${port}/sign-in`,
    // The specs serve their feed from 127.0.0.1 (e2e/fixture.ts).
    env: { FETCH_PRIVATE_ADDRESSES: '1', STAFF_EMAILS: 'staff@example.com' },
    reuseExistingServer: !process.env.CI
  }
});
