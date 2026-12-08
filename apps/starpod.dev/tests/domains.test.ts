import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { afterEach, beforeAll, expect, test, vi } from 'vitest';

import { hue, type Show } from '../src/server/model';

// The domain section's server side on the fake platform and a scratch
// database: connect, verify, go live, buy, register, fail and refund.
const migrations = resolve('drizzle');
let store: typeof import('../src/server/db/store');
let domains: typeof import('../src/server/domains');
let billing: typeof import('../src/server/billing');
let platform: typeof import('../src/server/platform');
let fakeBilling: typeof import('../src/server/platform/fake/billing');

const settings = {
  blurb: 'b',
  description: 'd',
  hosts: [{ name: 'Ada', bio: '', img: 'ada.jpg' }],
  platforms: {},
  rssFeed: 'https://example.com/feed.xml',
  theme: { accent: hue(292), mode: 'system' as const },
  analytics: true,
  indexable: true
};

const showFor = (id: string, plan: Show['plan']): Show => ({
  id,
  ownerId: 'u1',
  slug: id,
  feed: {
    url: 'https://example.com/feed.xml',
    title: 'Fixture',
    description: '',
    people: [],
    fingerprint: 'g:1'
  },
  draft: settings,
  published: settings,
  projectId: null,
  plan
});

const contact = {
  firstName: 'Ada',
  lastName: 'Lovelace',
  email: 'ada@example.com',
  phone: '+14155550123',
  address1: '1 Main St',
  city: 'San Francisco',
  state: 'CA',
  zip: '94107',
  country: 'US'
};

beforeAll(async () => {
  for (const key of [
    'VERCEL_TOKEN',
    'STRIPE_SECRET_KEY',
    'RESEND_API_KEY',
    'BLOB_READ_WRITE_TOKEN'
  ]) {
    delete process.env[key];
  }
  process.chdir(mkdtempSync(join(tmpdir(), 'starpod-domains-')));
  process.env.TURSO_DATABASE_URL = 'file:test.db';
  const { db } = await import('../src/server/db');
  await (
    await import('drizzle-orm/libsql/migrator')
  ).migrate(db, { migrationsFolder: migrations });
  const { user } = await import('../src/server/db/schema');
  await db
    .insert(user)
    .values({ id: 'u1', name: 'Ada', email: 'ada@example.com' });
  store = await import('../src/server/db/store');
  domains = await import('../src/server/domains');
  billing = await import('../src/server/billing');
  platform = await import('../src/server/platform');
  fakeBilling = await import('../src/server/platform/fake/billing');
});

afterEach(() => {
  vi.useRealTimers();
});

const fakeDeployments = () =>
  Object.values(
    JSON.parse(readFileSync('.data/fake-hosting.json', 'utf8'))
      .deployments as Record<string, { target: string; siteUrl?: string }>
  );

test('an own apex domain shows its records, goes live once verified, and moves the site', async () => {
  const show = showFor('own', {
    state: 'active',
    stripeSubscriptionId: 'sub_1'
  });
  await store.saveShow(show);

  const connected = await domains.connectDomain(show, 'https://www.MyShow.fm/');
  if (!connected.ok) throw new Error(connected.message);
  expect(connected.value).toMatchObject({
    name: 'myshow.fm',
    www: 'www.myshow.fm',
    state: 'awaiting_dns',
    status: { tone: 'waiting', title: 'Waiting for your DNS…' }
  });
  expect(
    connected.value.records.map(({ type, name, found }) => ({
      type,
      name,
      found
    }))
  ).toEqual([
    { type: 'A', name: '@', found: false },
    { type: 'CNAME', name: 'www', found: false }
  ]);

  platform.fakeControls.verifyDomain!('myshow.fm');
  // Many tabs poll at once: one transition, one deploy.
  const views = await Promise.all(
    [1, 2, 3].map(() => domains.refreshDomain(show, 'myshow.fm'))
  );
  expect(views.map((view) => view?.status.title)).toEqual(
    Array(3).fill('Connected — HTTPS is on')
  );
  const production = fakeDeployments().filter((d) => d.target === 'production');
  expect(production).toEqual([
    expect.objectContaining({ siteUrl: 'https://myshow.fm' })
  ]);
  expect((await store.getDomain('myshow.fm'))!.domain).toEqual({
    source: 'own',
    state: 'live'
  });

  // Removing it moves the site back to its free address.
  expect(
    await domains.removeDomain((await store.getShow('own'))!, 'myshow.fm')
  ).toEqual({ ok: true, value: null });
  expect(fakeDeployments().at(-1)).toMatchObject({
    target: 'production',
    siteUrl: 'https://own.starpod.dev'
  });
});

test('on a trial the domain connects but the site is not published to it', async () => {
  const show = showFor('trial', { state: 'trial' });
  await store.saveShow(show);
  const before = fakeDeployments().length;
  await domains.connectDomain(show, 'trialshow.fm');
  platform.fakeControls.verifyDomain!('trialshow.fm');
  const view = await domains.refreshDomain(show, 'trialshow.fm');
  expect(view?.status.title).toBe(
    'Connected — goes live when you start Standard'
  );
  expect(fakeDeployments().length).toBe(before);
});

test('one domain per show, and never another show’s', async () => {
  const other = showFor('other', { state: 'trial' });
  await store.saveShow(other);
  expect(await domains.connectDomain(other, 'trialshow.fm')).toMatchObject({
    ok: false,
    status: 409
  });
  const trial = (await store.getShow('trial'))!;
  expect(await domains.connectDomain(trial, 'second.fm')).toMatchObject({
    ok: false,
    message: expect.stringContaining('already uses trialshow.fm')
  });
  expect(await domains.connectDomain(trial, 'not a domain')).toMatchObject({
    ok: false,
    status: 400
  });
});

test('a stray record is named while DNS is wrong', async () => {
  const show = showFor('stray', { state: 'trial' });
  await store.saveShow(show);
  const connected = await domains.connectDomain(show, 'strayshow.com');
  expect(connected.ok && connected.value.status.title).toBe(
    'Found an old record pointing elsewhere — remove it'
  );
});

test('a bought domain registers, attaches and goes live', async () => {
  const show = showFor('buyer', {
    state: 'active',
    stripeSubscriptionId: 'sub_2'
  });
  await store.saveShow(show);
  const search = await domains.searchDomains(show, '');
  expect(search.map((quote) => quote.name)).toContain('buyer.fm');
  expect(await domains.searchDomains(show, 'takenshow.com')).toContainEqual({
    name: 'takenshow.com',
    available: false
  });

  const checkout = await domains.checkoutDomain(show, {
    name: 'buyer.fm',
    contact,
    email: 'ada@example.com',
    successUrl: 'http://localhost/back?domain=buyer.fm',
    cancelUrl: 'http://localhost/back'
  });
  if (!checkout.ok) throw new Error(checkout.message);
  const session = platform.fakeControls.checkoutSession!(
    checkout.value.url.split('/').pop()!
  )!;
  await billing.handleBillingEvent(session.event);
  expect((await domains.refreshDomain(show, 'buyer.fm'))?.status.title).toBe(
    'Registering your domain…'
  );

  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(Date.now() + 5000);
  const view = await domains.refreshDomain(show, 'buyer.fm');
  expect(view).toMatchObject({
    state: 'live',
    removable: false,
    status: { title: 'Connected — HTTPS is on' }
  });
  expect(fakeDeployments().at(-1)).toMatchObject({
    target: 'production',
    siteUrl: 'https://buyer.fm'
  });
  expect(await domains.removeDomain(show, 'buyer.fm')).toMatchObject({
    ok: false,
    status: 409
  });
});

test('a price that moves after payment fails the purchase and refunds it', async () => {
  const show = showFor('repriced', { state: 'trial' });
  await store.saveShow(show);
  const checkout = await domains.checkoutDomain(show, {
    name: 'repricedshow.com',
    contact,
    email: 'ada@example.com',
    successUrl: 'http://localhost/back',
    cancelUrl: 'http://localhost/back'
  });
  if (!checkout.ok) throw new Error(checkout.message);
  const session = platform.fakeControls.checkoutSession!(
    checkout.value.url.split('/').pop()!
  )!;
  await billing.handleBillingEvent(session.event);
  const view = await domains.refreshDomain(show, 'repricedshow.com');
  expect(view).toMatchObject({
    state: 'failed',
    removable: true,
    status: { tone: 'failed' }
  });
  expect(fakeBilling.fakeRefunds()).toContain(
    session.event.type === 'domain_paid' && session.event.paymentId
  );

  // The failure gives way to the next attempt.
  const again = await domains.connectDomain(show, 'repricedshow.org');
  expect(again.ok).toBe(true);
  expect(await store.getDomain('repricedshow.com')).toBeUndefined();
});

test('a taken name cannot be checked out', async () => {
  const show = showFor('taken', { state: 'trial' });
  await store.saveShow(show);
  expect(
    await domains.checkoutDomain(show, {
      name: 'takenname.com',
      contact,
      email: 'ada@example.com',
      successUrl: 'http://localhost/',
      cancelUrl: 'http://localhost/'
    })
  ).toMatchObject({ ok: false, status: 409 });
});
