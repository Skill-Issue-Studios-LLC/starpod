import { defineConfig } from '@playwright/test';

// The staging suite: Polar's sandbox, Resend, Vercel, Blob and
// Turso. Run it with `pnpm test:staging`, which checks the prerequisites,
// loads .env.staging, forwards Polar's webhooks and sets STAGING_RUN_ID.
if (!process.env.STAGING_RUN_ID) {
  throw new Error('Run the staging suite with `pnpm test:staging`, not playwright directly.');
}
const port = Number(process.env.STAGING_PORT || 4335);

export default defineConfig({
  testDir: 'e2e-staging',
  // Real builds and real money in test mode: one flow at a time.
  workers: 1,
  fullyParallel: false,
  retries: 0,
  // Each spec sets its own timeout from the builds it waits for.
  timeout: 15 * 60_000,
  expect: { timeout: 30_000 },
  globalTeardown: './e2e-staging/global-teardown.ts',
  // In CI, failures are annotated on the run and the report (with traces) is uploaded.
  reporter: process.env.CI ? [['list'], ['github'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL: `http://localhost:${port}`,
    channel: 'chrome',
    trace: 'retain-on-failure',
    // Smooth scrolling moves the page from under a click, and each retry starts it again.
    contextOptions: { reducedMotion: 'reduce' },
    navigationTimeout: 60_000,
    actionTimeout: 60_000
  },
  webServer: {
    command: `pnpm db:migrate && pnpm exec astro dev --port ${port} --ignore-lock`,
    url: `http://localhost:${port}/sign-in`,
    // Never a server started without the staging environment.
    reuseExistingServer: false,
    timeout: 180_000
  }
});
