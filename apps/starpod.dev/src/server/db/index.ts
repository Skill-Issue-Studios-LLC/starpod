import { mkdirSync } from 'node:fs';

import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';

import * as schema from './schema';

// Turso in production; a file under .data/ everywhere else.
const url = process.env.TURSO_DATABASE_URL ?? 'file:.data/dev.db';
if (url.startsWith('file:')) {
  try {
    mkdirSync('.data', { recursive: true });
  } catch (cause) {
    // A Vercel preview: its functions can't write files, and only production has the setting.
    throw new Error(
      'This deployment has no database: TURSO_DATABASE_URL is not set, and .data/dev.db can’t be created here. Set TURSO_DATABASE_URL and TURSO_AUTH_TOKEN to a database that isn’t production’s, or try this page with `pnpm --filter starpod.dev dev`.',
      { cause }
    );
  }
}

export const db = drizzle(
  createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN }),
  { schema }
);
