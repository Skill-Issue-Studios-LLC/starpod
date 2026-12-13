import { defineConfig } from '@playwright/test';

const port = Number(process.env.E2E_PORT ?? 4330);

// Runs on the fake platform (no provider keys in the environment).
export default defineConfig({
  testDir: 'e2e',
  // One astro dev server serves every test; in parallel its compiles starve
  // the long flows past their timeout.
  workers: 1,
  use: { baseURL: `http://localhost:${port}`, channel: 'chrome' },
  webServer: {
    command: `pnpm db:migrate && pnpm exec astro dev --port ${port} --ignore-lock`,
    url: `http://localhost:${port}/sign-in`,
    // The specs serve their feed from 127.0.0.1 (e2e/fixture.ts).
    env: { FETCH_PRIVATE_ADDRESSES: '1' },
    reuseExistingServer: !process.env.CI
  }
});
