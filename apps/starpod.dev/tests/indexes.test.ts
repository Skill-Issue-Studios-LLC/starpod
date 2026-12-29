import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createClient, type InValue } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';
import { beforeAll, expect, test, vi } from 'vitest';

import * as schema from '../src/server/db/schema';

// Runs the store's own queries, and asks SQLite how it would answer each.
const ran: { sql: string; args: InValue[] }[] = [];
const client = createClient({ url: `file:${join(mkdtempSync(join(tmpdir(), 'starpod-indexes-')), 'test.db')}` });
const db = drizzle(client, {
  schema,
  logger: { logQuery: (sql, args) => void ran.push({ sql, args: args as InValue[] }) }
});
vi.mock('../src/server/db/index', () => ({
  get db() {
    return db;
  }
}));

let store: typeof import('../src/server/db/store');

beforeAll(async () => {
  await migrate(db, { migrationsFolder: 'drizzle' });
  store = await import('../src/server/db/store');
  const at = new Date('2026-12-01T00:00:00Z');
  await db.insert(schema.user).values({ id: 'u1', name: 'Ada', email: 'ada@example.com' });
  await db.insert(schema.show).values(
    Array.from({ length: 20 }, (_, i) => ({ id: `s${i}`, ownerId: 'u1', createdBy: 'u1', slug: `s${i}`, feed: {}, draft: {}, planState: 'trial', plan: {}, createdAt: at }))
  );
  await db.insert(schema.deployment).values(
    Array.from({ length: 400 }, (_, i) => ({ id: `d${i}`, showId: `s${i % 20}`, state: 'ready', payload: { id: `d${i}`, target: 'preview', url: 'x' }, countedFor: i % 2 ? 'u1' : null, createdAt: at }))
  );
});

const since = new Date('2026-11-30T00:00:00Z');
const queries: Record<string, () => Promise<unknown>> = {
  deploymentsOf: () => store.deploymentsOf('s1'),
  recordedAs: () => store.recordedAs('s1', 'pending:x'),
  previewBuildingSince: () => store.previewBuildingSince('s1', since),
  'countPreviews, one account’s of one show': () => store.countPreviews({ countedFor: 'u1', showId: 's1', since }),
  'countPreviews, one account’s': () => store.countPreviews({ countedFor: 'u1', since }),
  'countPreviews, everyone’s': () => store.countPreviews({ since }),
  buildingDeploymentIds: () => store.buildingDeploymentIds(),
  countTrialShows: () => store.countTrialShows('u1'),
  showsOf: () => store.showsOf('nobody')
};

test.each(Object.entries(queries))('%s reads through an index', async (_, run) => {
  ran.length = 0;
  await run();
  expect(ran).toHaveLength(1);
  const { rows } = await client.execute({ sql: `explain query plan ${ran[0].sql}`, args: ran[0].args });
  const plan = rows.map((row) => String(row.detail));
  expect(plan.filter((step) => /^(SCAN|USE TEMP B-TREE)/.test(step) && !/USING (COVERING )?INDEX/.test(step))).toEqual([]);
});
