// Who is offered Standard's free trial, as Publish opens their checkout.
import { resolve } from 'node:path';

import { afterEach, beforeAll, expect, test, vi } from 'vitest';

import { FREE_DAYS } from '../src/lib/product';
import { hue, type Plan, type Show } from '../src/server/model';

let store: typeof import('../src/server/db/store');
let checkout: typeof import('../src/server/checkout');
let platform: typeof import('../src/server/platform').platform;
let payFakeCheckout: typeof import('../src/server/platform/fake/billing').payFakeCheckout;

beforeAll(async () => {
  for (const key of ['VERCEL_TOKEN', 'POLAR_ACCESS_TOKEN', 'RESEND_API_KEY', 'BLOB_READ_WRITE_TOKEN']) delete process.env[key];
  process.env.TURSO_DATABASE_URL = ':memory:';
  const { db } = await import('../src/server/db');
  await (await import('drizzle-orm/libsql/migrator')).migrate(db, { migrationsFolder: resolve('drizzle') });
  const { user } = await import('../src/server/db/schema');
  await db.insert(user).values(['new', 'paying', 'left', 'other', 'deleter', 'changer'].map((id) => ({ id, name: id, email: `${id}@example.com` })));
  store = await import('../src/server/db/store');
  checkout = await import('../src/server/checkout');
  ({ platform } = await import('../src/server/platform'));
  ({ payFakeCheckout } = await import('../src/server/platform/fake/billing'));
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

test('deleting the show that had Standard does not bring it back', async () => {
  await show('d1', 'deleter', { state: 'canceled', subscriptionId: 'sub_d1' });
  expect(await store.markDeleted('d1', 'deleter')).toBe(true);
  expect(await store.showsOf('deleter')).toEqual([]);
  expect(await offered(await show('d2', 'deleter', { state: 'trial' }))).toBeUndefined();
});

test('the checkout already open is changed to the trial its owner gets now', async () => {
  const page = 'https://starpod.studio/app/x';
  const press = async () => checkout.checkoutUrl((await store.getShow('c1'))!, 'a@example.com', page);
  const saved = async () => (await store.getShow('c1'))!.plan.checkout!;
  await show('c1', 'changer', { state: 'trial' });
  const url = await press();
  expect((await saved()).freeDays).toBe(FREE_DAYS);
  const changes = vi.spyOn(platform.billing, 'setFreeDays');
  expect(await press()).toBe(url);
  expect(changes).not.toHaveBeenCalled();

  await show('c2', 'changer', { state: 'active', subscriptionId: 'sub_c2' });
  expect(await press()).toBe(url);
  expect(changes).toHaveBeenCalledTimes(1);
  expect(changes.mock.calls[0]![1]).toBeUndefined();
  expect((await saved()).freeDays).toBeUndefined();
  const sold = (await payFakeCheckout((await saved()).id))!;
  expect(sold.event.changes[0]).not.toHaveProperty('freeUntil', expect.any(Number));
});

test('a second show, or one whose plan ended, is paid for from the start', async () => {
  await show('p1', 'paying', { state: 'active', subscriptionId: 'sub_p1' });
  expect(await offered(await show('p2', 'paying', { state: 'trial' }))).toBeUndefined();
  expect(await offered(await show('l1', 'left', { state: 'canceled', subscriptionId: 'sub_l1' }))).toBeUndefined();
});
