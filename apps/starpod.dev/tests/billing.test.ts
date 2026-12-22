import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import type { APIContext } from 'astro';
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
  await db.insert(user).values([
    { id: 'u1', name: 'Ada', email: 'ada@example.com' },
    { id: 'u2', name: 'Grace', email: 'grace@example.com' }
  ]);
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
  await payFor(await platform.platform.billing.checkoutSubscription({ showId: 's1', ownerId: 'u1', ...urls }));
  expect((await store.getShow('s1'))!.plan.state).toBe('active');
});

test('a checkout the former owner finishes after a claim grants nothing, and is revoked', async () => {
  await store.saveShow({ ...show, id: 's2', slug: 'handed-over' });
  const checkout = await platform.platform.billing.checkoutSubscription({ showId: 's2', ownerId: 'u1', ...urls });
  await store.setClaimToken('s2', 'u1', 'tok-s2');
  await store.takeLock('domain', 's2', 'claiming');
  expect(await store.claimShow('tok-s2', 'u2', 'claiming')).toBeDefined();
  await payFor(checkout);
  expect((await store.getShow('s2'))!.plan).toEqual({ state: 'trial' });
  const { subscriptionId } = platform.fakeControls.checkoutSession!(checkout.url.split('/').pop()!)!.event;
  expect(platform.fakeControls.revokedSubscriptions!()).toContain(subscriptionId);
});

test('an event for a show that isn’t here revokes nothing', async () => {
  await billing.handleBillingEvent({
    showId: 'elsewhere',
    ownerId: 'someone',
    subscriptionId: 'sub_elsewhere',
    changes: [{ type: 'subscribed', subscriptionId: 'sub_elsewhere' }]
  });
  expect(platform.fakeControls.revokedSubscriptions!()).not.toContain('sub_elsewhere');
});

test('a subscription from before owners were recorded still activates', async () => {
  await store.saveShow({ ...show, id: 's3', slug: 'legacy' });
  await billing.handleBillingEvent({
    showId: 's3',
    subscriptionId: 'sub_legacy',
    changes: [{ type: 'subscribed', subscriptionId: 'sub_legacy' }]
  });
  expect((await store.getShow('s3'))!.plan).toEqual({ state: 'active', subscriptionId: 'sub_legacy' });
  expect(platform.fakeControls.revokedSubscriptions!()).not.toContain('sub_legacy');
});

test('a checkout from before owners were recorded grants nothing once the show is claimed', async () => {
  await store.saveShow({ ...show, id: 's5', slug: 'legacy-handed-over' });
  await store.setClaimToken('s5', 'u1', 'tok-s5');
  await store.takeLock('domain', 's5', 'claiming');
  expect(await store.claimShow('tok-s5', 'u2', 'claiming')).toBeDefined();
  await billing.handleBillingEvent({
    showId: 's5',
    subscriptionId: 'sub_legacy_claimed',
    changes: [{ type: 'subscribed', subscriptionId: 'sub_legacy_claimed' }]
  });
  expect((await store.getShow('s5'))!.plan).toEqual({ state: 'trial' });
  expect(platform.fakeControls.revokedSubscriptions!()).toContain('sub_legacy_claimed');
});

test('Manage billing opens the portal only for the subscription’s own customer', async () => {
  await store.saveShow({ ...show, id: 's4', slug: 'portal' });
  await payFor(await platform.platform.billing.checkoutSubscription({ showId: 's4', ownerId: 'u1', ...urls }));
  const { GET } = await import('../src/pages/api/shows/[id]/billing');
  const as = (id: string, email: string) =>
    GET({
      params: { id: 's4' },
      locals: { signedIn: { user: { id, email } } },
      url: new URL('http://localhost/api/shows/s4/billing'),
      redirect: (to: string, status: number) => new Response(null, { status, headers: { location: to } })
    } as unknown as APIContext);
  expect((await as('u1', 'ada@example.com')).status).toBe(303);
  // Bought by this owner, but on a customer with another email: anyone's can be typed at checkout.
  expect((await as('u1', 'mallory@example.com')).status).toBe(403);
  // The show held by someone who is not the subscription's customer.
  await store.saveShow({ ...(await store.getShow('s4'))!, ownerId: 'u2' });
  expect((await as('u2', 'grace@example.com')).status).toBe(403);
});
