import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import type { APIContext } from 'astro';
import { beforeAll, describe, expect, test } from 'vitest';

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
  process.env.TURSO_DATABASE_URL = ':memory:';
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
  const session = (await platform.fakeControls.payCheckout!(id))!;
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
  await store.releaseLock('domain', 's2', 'claiming');
  await payFor(checkout);
  expect((await store.getShow('s2'))!.plan).toEqual({ state: 'trial' });
  const { subscriptionId } = (await platform.fakeControls.payCheckout!(checkout.url.split('/').pop()!))!.event;
  expect(await platform.fakeControls.revokedSubscriptions!()).toContain(subscriptionId);
});

test('an event for a show that isn’t here revokes nothing', async () => {
  await billing.handleBillingEvent({
    showId: 'elsewhere',
    ownerId: 'someone',
    subscriptionId: 'sub_elsewhere',
    changes: [{ type: 'subscribed', subscriptionId: 'sub_elsewhere', at: 1 }]
  });
  expect(await platform.fakeControls.revokedSubscriptions!()).not.toContain('sub_elsewhere');
});

test('a subscription from before owners were recorded still activates', async () => {
  await store.saveShow({ ...show, id: 's3', slug: 'legacy' });
  await billing.handleBillingEvent({
    showId: 's3',
    subscriptionId: 'sub_legacy',
    changes: [{ type: 'subscribed', subscriptionId: 'sub_legacy', at: 1 }]
  });
  expect((await store.getShow('s3'))!.plan).toMatchObject({ state: 'active', subscriptionId: 'sub_legacy' });
  expect(await platform.fakeControls.revokedSubscriptions!()).not.toContain('sub_legacy');
});

test('a checkout from before owners were recorded grants nothing once the show is claimed', async () => {
  await store.saveShow({ ...show, id: 's5', slug: 'legacy-handed-over' });
  await store.setClaimToken('s5', 'u1', 'tok-s5');
  await store.takeLock('domain', 's5', 'claiming');
  expect(await store.claimShow('tok-s5', 'u2', 'claiming')).toBeDefined();
  await store.releaseLock('domain', 's5', 'claiming');
  await billing.handleBillingEvent({
    showId: 's5',
    subscriptionId: 'sub_legacy_claimed',
    changes: [{ type: 'subscribed', subscriptionId: 'sub_legacy_claimed', at: 1 }]
  });
  expect((await store.getShow('s5'))!.plan).toEqual({ state: 'trial' });
  expect(await platform.fakeControls.revokedSubscriptions!()).toContain('sub_legacy_claimed');
});

async function claimedShow(id: string) {
  await store.saveShow({ ...show, id, slug: `claimed-${id}` });
  await store.setClaimToken(id, 'u1', `tok-${id}`);
  await store.takeLock('domain', id, 'claiming');
  expect(await store.claimShow(`tok-${id}`, 'u2', 'claiming')).toBeDefined();
  await store.releaseLock('domain', id, 'claiming');
}

test('a revoked legacy subscription leaves the new owner on their own live one', async () => {
  await claimedShow('s6');
  await billing.handleBillingEvent({
    showId: 's6',
    ownerId: 'u2',
    subscriptionId: 'sub_u2',
    changes: [{ type: 'subscribed', subscriptionId: 'sub_u2', at: 1 }]
  });
  // A delivery for the new owner's subscription that read the newer legacy one as the show's.
  await billing.handleBillingEvent({
    showId: 's6',
    ownerId: 'u2',
    subscriptionId: 'sub_u2',
    changes: [{ type: 'subscribed', subscriptionId: 'sub_legacy_s6', at: 1 }]
  });
  await billing.handleBillingEvent({
    showId: 's6',
    subscriptionId: 'sub_legacy_s6',
    boughtBy: 'u2',
    changes: [
      { type: 'ended', subscriptionId: 'sub_legacy_s6' },
      { type: 'subscribed', subscriptionId: 'sub_u2', at: 1 }
    ]
  });
  expect((await store.getShow('s6'))!.plan).toMatchObject({
    state: 'active',
    subscriptionId: 'sub_u2',
    ended: ['sub_legacy_s6']
  });
  expect(await platform.fakeControls.revokedSubscriptions!()).not.toContain('sub_u2');
});

test('a legacy subscription revoked on a claimed trial show can’t become the plan later', async () => {
  await claimedShow('s7');
  await billing.handleBillingEvent({
    showId: 's7',
    subscriptionId: 'sub_legacy_s7',
    changes: [{ type: 'ended', subscriptionId: 'sub_legacy_s7' }]
  });
  expect((await store.getShow('s7'))!.plan.state).toBe('trial');
  // The new owner's delivery that read the legacy one while it was still live, committing last.
  await billing.handleBillingEvent({
    showId: 's7',
    ownerId: 'u2',
    subscriptionId: 'sub_u2_s7',
    changes: [{ type: 'subscribed', subscriptionId: 'sub_legacy_s7', at: 1 }]
  });
  expect((await store.getShow('s7'))!.plan.state).toBe('trial');
});

test('a former owner’s paused subscription doesn’t become the plan of the show they handed over', async () => {
  await claimedShow('s8');
  const canceled = { state: 'canceled', subscriptionId: 'sub_u2_s8' } as const;
  await store.changePlan('s8', () => canceled);
  // The lookup lags: it still has the new owner's own subscription, which has ended.
  await billing.handleBillingEvent({
    showId: 's8',
    subscriptionId: 'sub_legacy_s8',
    boughtBy: 'u2',
    changes: [
      { type: 'paused', subscriptionId: 'sub_legacy_s8', at: 2 },
      { type: 'subscribed', subscriptionId: 'sub_u2_s8', at: 1 }
    ]
  });
  expect((await store.getShow('s8'))!.plan).toEqual(canceled);
  expect(await platform.fakeControls.revokedSubscriptions!()).toContain('sub_legacy_s8');
});

describe('a former owner’s subscription, delivered while a claim hands the show back to them', () => {
  /** u1 bought `sub` for the show u2 holds, and u2's claim link is out, with a claim holding the show's lock. */
  const handingBack = async (id: string, sub: string) => {
    await claimedShow(id);
    await store.setClaimToken(id, 'u2', `back-${id}`);
    await store.takeLock('domain', id, 'handing back');
    return billing.handleBillingEvent({
      showId: id,
      ownerId: 'u1',
      subscriptionId: sub,
      changes: [{ type: 'subscribed', subscriptionId: sub, at: 1 }]
    });
  };

  test('is not revoked once they hold it again: it is the plan’s', async () => {
    const delivered = handingBack('s9', 'sub_back');
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await store.claimShow('back-s9', 'u1', 'handing back')).toBeDefined();
    await store.releaseLock('domain', 's9', 'handing back');
    await delivered;
    expect(await platform.fakeControls.revokedSubscriptions!()).not.toContain('sub_back');
    expect((await store.getShow('s9'))!.plan).toMatchObject({ state: 'active', subscriptionId: 'sub_back' });
  });

  test('is left for Polar’s next try while the claim goes on', async () => {
    await expect(handingBack('s10', 'sub_waits')).rejects.toThrow();
    expect(await platform.fakeControls.revokedSubscriptions!()).not.toContain('sub_waits');
  });
});

test('a former owner’s live subscription is revoked, and leaves the new owner on their own paused one', async () => {
  await claimedShow('s11');
  await billing.handleBillingEvent({
    showId: 's11',
    subscriptionId: 'sub_legacy_s11',
    boughtBy: 'u2',
    changes: [
      { type: 'subscribed', subscriptionId: 'sub_legacy_s11', at: 1 },
      { type: 'paused', subscriptionId: 'sub_u2_s11', at: 1 }
    ]
  });
  expect((await store.getShow('s11'))!.plan).toMatchObject({ state: 'paused', subscriptionId: 'sub_u2_s11' });
  expect(await platform.fakeControls.revokedSubscriptions!()).toContain('sub_legacy_s11');
});

describe('two deliveries in flight at once', () => {
  const says = (id: string, type: 'subscribed' | 'paused', at: number) => ({
    showId: id,
    ownerId: 'u1',
    subscriptionId: 'sub_1',
    changes: [{ type, subscriptionId: 'sub_1', at }]
  });
  test.each([
    ['a pause', 'subscribed', 'paused'],
    ['a resume', 'paused', 'subscribed']
  ] as const)('%s holds when the copy from before it is saved last', async (what, before, now) => {
    const id = `flight-${now}`;
    await store.saveShow({ ...show, id, slug: id, plan: { state: 'active', subscriptionId: 'sub_1' } });
    await billing.handleBillingEvent(says(id, now, 2));
    const { plan } = (await store.getShow(id))!;
    expect(plan.state, what).toBe(now === 'paused' ? 'paused' : 'active');
    await billing.handleBillingEvent(says(id, before, 1));
    expect((await store.getShow(id))!.plan).toEqual(plan);
  });
});

test('Manage billing opens the portal only for the subscription’s own customer', async () => {
  await store.saveShow({ ...show, id: 's4', slug: 'portal' });
  await payFor(await platform.platform.billing.checkoutSubscription({ showId: 's4', ownerId: 'u1', ...urls }));
  const { GET } = await import('../src/pages/api/shows/[id]/billing');
  const as = (id: string, email: string, mode = 'cors') =>
    GET({
      params: { id: 's4' },
      request: new Request('http://localhost/api/shows/s4/billing', { headers: { 'sec-fetch-mode': mode } }),
      locals: { signedIn: { user: { id, email } } },
      url: new URL('http://localhost/api/shows/s4/billing'),
      redirect: (to: string, status: number) => new Response(null, { status, headers: { location: to } })
    } as unknown as APIContext);
  expect((await as('u1', 'ada@example.com')).status).toBe(303);
  // Bought by this owner, but on a customer with another email: anyone's can be typed at checkout.
  expect((await as('u1', 'mallory@example.com')).status).toBe(403);
  // Opened as a page, where JSON would be all there is to see.
  expect((await as('u1', 'mallory@example.com', 'navigate')).headers.get('location')).toBe('/app/portal?billing=refused#plan');
  // The show held by someone who is not the subscription's customer.
  await store.saveShow({ ...(await store.getShow('s4'))!, ownerId: 'u2' });
  expect((await as('u2', 'grace@example.com')).status).toBe(403);
});
