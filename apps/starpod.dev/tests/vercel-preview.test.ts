import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { beforeAll, expect, test, vi } from 'vitest';

import { sendSignInLink } from '../src/server/sign-in-link';

// Studio as a Vercel preview runs it: a database, no keys, and nowhere to write files.
const migrations = resolve('drizzle');
const HOST = 'starpod-git-a-branch.vercel.app';
let auth: typeof import('../src/server/auth').auth;
let server: typeof import('../src/server/platform');

beforeAll(async () => {
  const dir = mkdtempSync(join(tmpdir(), 'starpod-preview-'));
  process.chdir(dir);
  for (const key of ['VERCEL_TOKEN', 'POLAR_ACCESS_TOKEN', 'RESEND_API_KEY', 'BLOB_READ_WRITE_TOKEN', 'BETTER_AUTH_URL']) {
    vi.stubEnv(key, undefined);
  }
  vi.stubEnv('VERCEL_ENV', 'preview');
  vi.stubEnv('VERCEL_URL', 'starpod-abc123.vercel.app');
  vi.stubEnv('VERCEL_BRANCH_URL', HOST);
  vi.stubEnv('BETTER_AUTH_SECRET', 'a-secret-of-the-previews-own-0123456789');
  vi.stubEnv('TURSO_DATABASE_URL', `file:${join(dir, 'db.sqlite')}`);
  const { db } = await import('../src/server/db');
  await (await import('drizzle-orm/libsql/migrator')).migrate(db, { migrationsFolder: migrations });
  ({ auth } = await import('../src/server/auth'));
  server = await import('../src/server/platform');
});

const from = (host: string) => new Request(`https://${host}/sign-in`, { method: 'POST', headers: { host, origin: `https://${host}` } });

test('a sign-in link is for the preview it was asked for on, and can be read back', async () => {
  expect(await sendSignInLink(auth, from(HOST), 'ada@example.com')).toBe(true);
  const link = new URL((await server.fakeControls.signInLink!('ada@example.com'))!);
  expect(link.origin).toBe(`https://${HOST}`);
  const signedIn = await auth.handler(new Request(link, { headers: { host: HOST } }));
  expect(signedIn.headers.get('set-cookie')).toContain('session_token');
  expect(signedIn.headers.get('location')).toContain('/app');
});

test('another host gets no sign-in link', async () => {
  await expect(sendSignInLink(auth, from('evil.example'), 'eve@example.com')).rejects.toThrow();
  expect(await server.fakeControls.signInLink!('eve@example.com')).toBeUndefined();
});

test('the stand-ins remember a checkout with no file written', async () => {
  const { billing } = server.platform;
  const opened = await billing.checkoutSubscription({ showId: 's1', ownerId: 'u1', email: 'ada@example.com', successUrl: '/app', cancelUrl: '/app' });
  const checkout = { ...opened, ownerId: 'u1' };
  expect(await billing.checkoutState(checkout)).toBe('payable');
  await server.fakeControls.payCheckout!(checkout.id);
  expect(await billing.checkoutState(checkout)).toBe('taken');
  // db/index.ts makes the folder for this test's local database; nothing is put in it.
  expect(readdirSync('.data')).toEqual([]);
});
