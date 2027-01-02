// Who is offered Standard's free trial, as Publish opens their checkout.
import { resolve } from 'node:path';

import { afterEach, beforeAll, expect, test, vi } from 'vitest';

import { FREE_DAYS } from '../src/lib/product';
import { hue, type Plan, type Show } from '../src/server/model';

let store: typeof import('../src/server/db/store');
let checkout: typeof import('../src/server/checkout');
let platform: typeof import('../src/server/platform').platform;

beforeAll(async () => {
  for (const key of ['VERCEL_TOKEN', 'POLAR_ACCESS_TOKEN', 'RESEND_API_KEY', 'BLOB_READ_WRITE_TOKEN']) delete process.env[key];
  process.env.TURSO_DATABASE_URL = ':memory:';
  const { db } = await import('../src/server/db');
  await (await import('drizzle-orm/libsql/migrator')).migrate(db, { migrationsFolder: resolve('drizzle') });
  const { user } = await import('../src/server/db/schema');
  await db.insert(user).values(['new', 'paying', 'left', 'other'].map((id) => ({ id, name: id, email: `${id}@example.com` })));
  store = await import('../src/server/db/store');
  checkout = await import('../src/server/checkout');
  ({ platform } = await import('../src/server/platform'));
});
afterEach(() => void vi.restoreAllMocks());

async function show(id: string, ownerId: string, plan: Plan): Promise<Show> {
  const made: Show = {
    id, ownerId, slug: id, plan,
    feed: { url: 'https://example.com/feed.xml', title: 'F', description: '', people: [], fingerprint: 'g:1' },
    draft: { blurb: 'b', description: 'd', people: [], sponsors: [], platforms: {}, rssFeed: 'https://example.com/feed.xml', theme: { accent: hue(292), mode: 'system' }, analytics: true },
    published: null, publication: null, projectId: null, claimToken: null
  };
  await store.saveShow(made);
  return made;
}

/** The free days of the checkout that Publish opens. */
async function offered(to: Show) {
  const opens = vi.spyOn(platform.billing, 'checkoutSubscription');
  await checkout.checkoutUrl(to, 'a@example.com', 'https://starpod.studio/app/x');
  return opens.mock.calls[0][0].freeDays;
}

test('an owner who has not had Standard gets it, however many previews they have', async () => {
  await show('n1', 'new', { state: 'trial' });
  // Somebody else's plan, and a former owner's that ended, are not theirs.
  await show('o1', 'other', { state: 'active', subscriptionId: 'sub_other' });
  expect(await offered(await show('n2', 'new', { state: 'trial', ended: ['sub_former'] }))).toBe(FREE_DAYS);
});

test('a second show, or one whose plan ended, is paid for from the start', async () => {
  await show('p1', 'paying', { state: 'active', subscriptionId: 'sub_p1' });
  expect(await offered(await show('p2', 'paying', { state: 'trial' }))).toBeUndefined();
  expect(await offered(await show('l1', 'left', { state: 'canceled', subscriptionId: 'sub_l1' }))).toBeUndefined();
});
