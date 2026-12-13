import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { beforeAll, expect, test } from 'vitest';

import { hue, type Show } from '../src/server/model';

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
  plan: { state: 'active', subscriptionId: 'sub_1' }
};

test('a show comes back as it went in', async () => {
  await store.saveShow(show);
  expect(await store.getShow('s1')).toEqual(show);
  await store.saveShow({ ...show, plan: { state: 'canceled', subscriptionId: 'sub_1' } });
  expect((await store.showsOf('u1'))[0].plan).toEqual({ state: 'canceled', subscriptionId: 'sub_1' });
});

test('an update writes only its own fields', async () => {
  await store.saveShow(show);
  // Billing cancels while a deploy holds the older, active show.
  await store.updateShow('s1', { plan: { state: 'canceled', subscriptionId: 'sub_1' } });
  await store.updateShow('s1', { projectId: 'prj_1' });
  expect(await store.getShow('s1')).toEqual({
    ...show,
    projectId: 'prj_1',
    plan: { state: 'canceled', subscriptionId: 'sub_1' }
  });
});

test('builds are numbered in order, and only the highest number publishes', async () => {
  await store.saveShow(show);
  const [a, b] = [await store.nextBuildSeq('s1'), await store.nextBuildSeq('s1')];
  expect(b).toBeGreaterThan(a);
  const publish = (seq: number, blurb: string) =>
    store.publishIfNewer('s1', { seq, settings: { ...show.draft, blurb }, siteUrl: 'https://x', fingerprint: `f${seq}` });
  expect(await publish(b, 'b')).toBe(true);
  expect(await publish(a, 'a')).toBe(false);
  // A rebuild of the same settings publishes again.
  expect(await publish(b, 'b')).toBe(true);
  expect(await store.getShow('s1')).toMatchObject({
    published: { blurb: 'b' },
    publication: { seq: b, siteUrl: 'https://x' },
    feed: { fingerprint: `f${b}` }
  });
});

test('a plan change starts again when another lands first', async () => {
  await store.saveShow(show);
  const seen: string[] = [];
  let meanwhile: Promise<void> | undefined;
  await store.changePlan('s1', (plan) => {
    seen.push(plan.state);
    // Another webhook cancels between this one's read and its write.
    meanwhile ??= store.updateShow('s1', { plan: { state: 'canceled', subscriptionId: 'sub_1' } });
    return plan.state === 'active' ? { ...plan, state: 'past_due' } : plan;
  });
  await meanwhile;
  expect(seen).toEqual(['active', 'canceled']);
  expect((await store.getShow('s1'))?.plan).toEqual({ state: 'canceled', subscriptionId: 'sub_1' });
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

  const records = [{ type: 'A' as const, name: '@', value: '76.76.21.21' }];
  await store.saveDomain('s1', 'fixture.fm', { state: 'awaiting_dns', records });
  expect(await store.getDomain('fixture.fm')).toEqual({
    name: 'fixture.fm',
    showId: 's1',
    domain: { state: 'awaiting_dns', records }
  });
});
