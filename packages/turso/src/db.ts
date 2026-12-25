import { drizzle } from 'drizzle-orm/libsql';

import * as schema from './schema';

/**
 * The database, through Drizzle. The cast source passes ASTRO_DB_REMOTE_URL
 * and ASTRO_DB_APP_TOKEN; standalone scripts (a seed) pass their own. The
 * signal cancels requests over HTTP, which closing the client leaves running.
 */
export function createDb(url: string, authToken?: string, signal?: AbortSignal) {
  return drizzle({
    connection: {
      url,
      authToken,
      ...(signal && { fetch: (request: Request) => fetch(request, { signal }) })
    },
    schema
  });
}

export type Database = ReturnType<typeof createDb>;
