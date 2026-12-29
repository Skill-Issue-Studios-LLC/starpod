import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

import type { PlaywrightTestConfig } from '@playwright/test';

const freePort = fileURLToPath(new URL('./free-port.mjs', import.meta.url));

export function e2eServer(dir: string, command: (port: number) => string) {
  const hash = createHash('sha1').update(dir).digest().readUInt32BE();
  const port = Number(process.env.E2E_PORT || 20000 + (hash % 10000));
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(
      `E2E_PORT must be a whole number from 1 to 65535, not "${process.env.E2E_PORT}".`
    );
  }
  const baseURL = `http://localhost:${port}`;
  const webServer = process.env.E2E_REUSE
    ? { command: command(port), url: baseURL, reuseExistingServer: true }
    : {
        command: `node "${freePort}" ${port} && ${command(port)}`,
        // Not `url`: Playwright polls it while the command runs and accepts an
        // answer from any process, so another checkout's server could pass.
        wait: { stdout: new RegExp(`localhost:${port}\\b`) }
      };
  return { baseURL, webServer } satisfies {
    baseURL: string;
    webServer: PlaywrightTestConfig['webServer'];
  };
}
