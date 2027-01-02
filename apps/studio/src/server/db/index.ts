import { mkdirSync } from 'node:fs';

import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { SQLitePreparedQuery } from 'drizzle-orm/sqlite-core/session';

import * as schema from './schema';

// Turso in production; a file under .data/ everywhere else.
const url = process.env.TURSO_DATABASE_URL ?? 'file:.data/dev.db';
if (url.startsWith('file:')) {
  try {
    mkdirSync('.data', { recursive: true });
  } catch (cause) {
    // A Vercel preview: its functions can't write files, and only production has the setting.
    throw new Error(
      'This deployment has no database: TURSO_DATABASE_URL is not set, and .data/dev.db can’t be created here. Set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN to a database that isn’t production’s, or try this page with `pnpm --filter starpod-studio dev`.',
      { cause }
    );
  }
}

// The error Drizzle throws for a failed query ends with the query's values,
// and a site's token or a session's may be one of them. Astro and every catch
// that logs would put it in the logs, so the values never reach the error.
// Nothing else reads them here: they are the key of Drizzle's cache, which is off.
type Queries = { queryWithCache(query: string, values: unknown[], run: () => Promise<unknown>): Promise<unknown> };
const queries = SQLitePreparedQuery.prototype as unknown as Queries;
const { queryWithCache } = queries;
queries.queryWithCache = function (query, _values, run) {
  return queryWithCache.call(this, query, [], run);
};

export const db = drizzle(
  createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN }),
  { schema }
);
