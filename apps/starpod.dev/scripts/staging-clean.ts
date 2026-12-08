// `pnpm staging:clean`: removes what staging runs left behind more than a
// day ago (Vercel projects and DNS records, Blob photos, Stripe test
// customers and clocks, Turso rows), all found by their `stg-` tag.
import { existsSync } from 'node:fs';

import { cleanUp } from '../e2e-staging/cleanup.ts';

if (existsSync('.env.staging')) process.loadEnvFile('.env.staging');
// A key left blank in the file means unset, so the defaults apply.
for (const [key, value] of Object.entries(process.env)) if (value === '') delete process.env[key];

const before = new Date(Date.now() - 24 * 60 * 60 * 1000);
try {
  const cleaned = await cleanUp({ prefix: 'stg-', before });
  console.log(cleaned.length > 0 ? `Removed:\n  ${cleaned.join('\n  ')}` : 'Nothing older than a day to remove.');
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
