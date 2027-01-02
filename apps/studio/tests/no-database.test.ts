import { expect, test, vi } from 'vitest';

// As on Vercel, whose functions can't write beside their code.
vi.mock('node:fs', async (original) => ({
  ...(await original<typeof import('node:fs')>()),
  mkdirSync: () => {
    throw Object.assign(new Error("ENOENT: no such file or directory, mkdir '.data'"), { code: 'ENOENT' });
  }
}));

test('a deployment with no database names the setting it lacks', async () => {
  vi.stubEnv('TURSO_DATABASE_URL', undefined);
  await expect(import('../src/server/db')).rejects.toThrow(/TURSO_DATABASE_URL is not set/);
});
