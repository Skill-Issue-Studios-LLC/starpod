import { defineConfig } from '@playwright/test';

const port = Number(process.env.E2E_PORT ?? 4330);

// Runs on the fake platform (no provider keys in the environment).
export default defineConfig({
  testDir: 'e2e',
  use: { baseURL: `http://localhost:${port}`, channel: 'chrome' },
  webServer: {
    command: `pnpm db:migrate && pnpm exec astro dev --port ${port}`,
    url: `http://localhost:${port}/sign-in`,
    reuseExistingServer: !process.env.CI
  }
});
