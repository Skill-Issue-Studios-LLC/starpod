import { fileURLToPath } from 'node:url';

import { defineConfig } from 'vitest/config';

export default defineConfig({
  // apps/hosted-site is outside the workspace, so its sharp would be the root's
  // older one, and two versions of sharp can't run in one process.
  resolve: { alias: { sharp: fileURLToPath(import.meta.resolve('sharp')) } },
  test: {
    // SITE_BUILD=1 (pnpm test:site) runs the slow real build of a generated site instead.
    include: process.env.SITE_BUILD ? ['tests/site-build.slow.ts'] : ['tests/**/*.test.ts'],
    environment: 'node'
  }
});
