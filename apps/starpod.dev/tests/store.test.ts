import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { beforeAll, expect, test } from 'vitest';

import { hue, usd, type Show } from '../src/server/model';

let store: typeof import('../src/server/db/store');

beforeAll(async () => {
  process.env.TURSO_DATABASE_URL = `file:${join(mkdtempSync(join(tmpdir(), 'starpod-db-')), 'test.db')}`;
  const { db } = await import('../src/server/db');
  const { migrate } = await import('drizzle-orm/libsql/migrator');
  await migrate(db, { migrationsFolder: 'drizzle' });
  const { user } = await import('../src/server/db/schema');
  await db.insert(user).values({ id: 'u1', name: 'Ada', email: 'ada@example.com' });
  store = await import('../src/server/db/store');
});

const show: Show = {
  id: 's1',
  ownerId: 'u1',
  slug: 'fixture',
  feed: {
    url: 'https://example.com/feed.xml',
    title: 'Fixture',
    description: 'A show.',
    people: [],
    fingerprint: 'guid-1:1'
  },
  draft: {
    blurb: 'A show.',
    description: 'A show.',
    hosts: [],
    platforms: {},
    rssFeed: 'https://example.com/feed.xml',
    theme: { accent: hue(292), mode: 'system' },
    analytics: true,
    indexable: true
  },
  published: null,
  projectId: null,
  plan: { state: 'active', stripeSubscriptionId: 'sub_1' }
};

test('a show comes back as it went in', async () => {
  await store.saveShow(show);
  expect(await store.getShow('s1')).toEqual(show);
  await store.saveShow({ ...show, plan: { state: 'canceled' } });
  expect((await store.showsOf('u1'))[0].plan).toEqual({ state: 'canceled' });
});

test('deployments and domains come back as their unions', async () => {
  await store.saveDeployment('s1', {
    state: 'building',
    id: 'd1',
    target: 'preview',
    startedAt: '2026-12-08T00:00:00.000Z'
  });
  await store.saveDeployment('s1', {
    state: 'ready',
    id: 'd1',
    target: 'preview',
    url: 'https://d1.example'
  });
  expect(await store.deploymentsOf('s1')).toEqual([
    { state: 'ready', id: 'd1', target: 'preview', url: 'https://d1.example' }
  ]);

  await store.saveDomain('s1', 'fixture.fm', {
    source: 'purchase',
    state: 'checkout',
    quote: usd(12),
    stripeSessionId: 'cs_1'
  });
  expect(await store.getDomain('fixture.fm')).toEqual({
    name: 'fixture.fm',
    showId: 's1',
    domain: { source: 'purchase', state: 'checkout', quote: 12, stripeSessionId: 'cs_1' }
  });
});
