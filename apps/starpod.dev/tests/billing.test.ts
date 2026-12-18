import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { beforeAll, expect, test } from 'vitest';

import { hue, type Show } from '../src/server/model';

// Runs the fake platform end to end: fake checkout and the shared billing
// handler, on a scratch database.
const migrations = resolve('drizzle');
let store: typeof import('../src/server/db/store');
let billing: typeof import('../src/server/billing');
let platform: typeof import('../src/server/platform');

const show: Show = {
  id: 's1',
  ownerId: 'u1',
  slug: 'fixture',
  feed: { url: 'https://example.com/feed.xml', title: 'Fixture', description: '', people: [], fingerprint: 'g:1' },
  draft: {
    blurb: 'b',
    description: 'd',
    people: [],
    sponsors: [],
    platforms: {},
    rssFeed: 'https://example.com/feed.xml',
    theme: { accent: hue(292), mode: 'system' },
    analytics: true,
  },
  published: null,
  publication: null,
  projectId: null,
  claimToken: null,
  plan: { state: 'trial' }
};

beforeAll(async () => {
  for (const key of ['VERCEL_TOKEN', 'POLAR_ACCESS_TOKEN', 'RESEND_API_KEY', 'BLOB_READ_WRITE_TOKEN']) {
    delete process.env[key];
  }
  process.chdir(mkdtempSync(join(tmpdir(), 'starpod-fakes-')));
  process.env.TURSO_DATABASE_URL = 'file:test.db';
  const { db } = await import('../src/server/db');
  await (await import('drizzle-orm/libsql/migrator')).migrate(db, { migrationsFolder: migrations });
  const { user } = await import('../src/server/db/schema');
  await db.insert(user).values({ id: 'u1', name: 'Ada', email: 'ada@example.com' });
  store = await import('../src/server/db/store');
  billing = await import('../src/server/billing');
  platform = await import('../src/server/platform');
  await store.saveShow(show);
});

async function payFor(checkout: { url: string }) {
  const id = checkout.url.split('/').pop()!;
  const session = platform.fakeControls.checkoutSession!(id)!;
  await billing.handleBillingEvent(session.event);
  // A repeated webhook changes nothing.
  await billing.handleBillingEvent(session.event);
}

const urls = { email: 'ada@example.com', successUrl: '/app', cancelUrl: '/app' };

test('subscribing activates the plan', async () => {
  await payFor(await platform.platform.billing.checkoutSubscription({ showId: 's1', ...urls }));
  expect((await store.getShow('s1'))!.plan.state).toBe('active');
});
