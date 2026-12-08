import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { beforeAll, expect, test } from 'vitest';

import { hue, usd, type Show } from '../src/server/model';

// Runs the fake platform end to end: fake checkout, the shared billing
// handler, the fake registrar and refunds, on a scratch database.
const migrations = resolve('drizzle');
let store: typeof import('../src/server/db/store');
let billing: typeof import('../src/server/billing');
let platform: typeof import('../src/server/platform');
let fakeBilling: typeof import('../src/server/platform/fake/billing');

const show: Show = {
  id: 's1',
  ownerId: 'u1',
  slug: 'fixture',
  feed: { url: 'https://example.com/feed.xml', title: 'Fixture', description: '', people: [], fingerprint: 'g:1' },
  draft: {
    blurb: 'b',
    description: 'd',
    hosts: [],
    platforms: {},
    rssFeed: 'https://example.com/feed.xml',
    theme: { accent: hue(292), mode: 'system' },
    analytics: true,
    indexable: true
  },
  published: null,
  projectId: null,
  plan: { state: 'trial' }
};

beforeAll(async () => {
  for (const key of ['VERCEL_TOKEN', 'STRIPE_SECRET_KEY', 'RESEND_API_KEY', 'BLOB_READ_WRITE_TOKEN']) {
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
  fakeBilling = await import('../src/server/platform/fake/billing');
  await store.saveShow(show);
});

async function payFor(checkout: { url: string }) {
  const id = checkout.url.split('/').pop()!;
  const session = platform.fakeControls.checkoutSession!(id)!;
  await billing.handleBillingEvent(session.event);
  // A repeated webhook changes nothing.
  await billing.handleBillingEvent(session.event);
  return session.event;
}

const urls = { email: 'ada@example.com', successUrl: '/app', cancelUrl: '/app' };
const contact = {
  firstName: 'Ada',
  lastName: 'Lovelace',
  email: 'ada@example.com',
  phone: '+442071234567',
  address1: '12 St James Square',
  city: 'London',
  state: '',
  zip: 'SW1Y 4JH',
  country: 'GB'
};

test('subscribing activates the plan', async () => {
  await payFor(await platform.platform.billing.checkoutSubscription({ showId: 's1', ...urls }));
  expect((await store.getShow('s1'))!.plan.state).toBe('active');
});

test('a paid domain at the quoted price is bought and registers', async () => {
  const [quote] = await platform.platform.registrar.search(['fixture.com']);
  if (!quote.available) throw new Error('fixture.com should be free');
  const checkout = await platform.platform.billing.checkoutDomain({ showId: 's1', domain: 'fixture.com', price: quote.price, contact, ...urls });
  await store.saveDomain('s1', 'fixture.com', { source: 'purchase', state: 'checkout', quote: quote.price, stripeSessionId: checkout.id });
  await payFor(checkout);
  expect((await store.getDomain('fixture.com'))!.domain.state).toBe('registering');
  expect(fakeBilling.fakeRefunds()).toEqual([]);
});

test('a price that moved since the quote fails the domain and refunds once', async () => {
  // The fake registrar charges $5 over the quote for "repriced…" names.
  const checkout = await platform.platform.billing.checkoutDomain({ showId: 's1', domain: 'repriced.fm', price: usd(89), contact, ...urls });
  await store.saveDomain('s1', 'repriced.fm', { source: 'purchase', state: 'checkout', quote: usd(89), stripeSessionId: checkout.id });
  const event = await payFor(checkout);
  expect((await store.getDomain('repriced.fm'))!.domain).toEqual({ source: 'purchase', state: 'failed', reason: 'price_mismatch' });
  expect(fakeBilling.fakeRefunds()).toEqual([event.type === 'domain_paid' && event.paymentId]);
});

test('the registrant typed in the app is who the registrar gets', async () => {
  const checkout = await platform.platform.billing.checkoutDomain({ showId: 's1', domain: 'fixture.co', price: usd(25), contact, ...urls });
  const id = checkout.url.split('/').pop()!;
  expect(platform.fakeControls.checkoutSession!(id)!.event).toMatchObject({ type: 'domain_paid', contact });
});

test('a payment for a purchase that was removed is refunded, and only that', async () => {
  const before = fakeBilling.fakeRefunds().length;
  const checkout = await platform.platform.billing.checkoutDomain({ showId: 's1', domain: 'gone.com', price: usd(11.25), contact, ...urls });
  const event = await payFor(checkout);
  expect(await store.getDomain('gone.com')).toBeUndefined();
  // payFor delivers the event twice; the refund is keyed by payment, so Stripe refunds once.
  expect(new Set(fakeBilling.fakeRefunds().slice(before))).toEqual(
    new Set([event.type === 'domain_paid' && event.paymentId])
  );
});

test('Stripe carries the registrant in metadata, field by field', async () => {
  const { registrantFrom, registrantMetadata } = await import('../src/server/platform/stripe-billing');
  const metadata = { showId: 's1', domain: 'fixture.com', ...registrantMetadata(contact) };
  expect(Object.values(metadata).every((value) => value.length <= 500)).toBe(true);
  expect(registrantFrom(metadata)).toEqual(contact);
  expect(registrantFrom({ showId: 's1' })).toBeNull();
});
