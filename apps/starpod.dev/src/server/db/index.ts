import { mkdirSync } from 'node:fs';

import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';

import * as schema from './schema';

// Turso in production; a file under .data/ everywhere else.
const url = process.env.TURSO_DATABASE_URL ?? 'file:.data/dev.db';
if (url.startsWith('file:')) {
  mkdirSync('.data', { recursive: true });
}

export const db = drizzle(
  createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN }),
  { schema }
);
