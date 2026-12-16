// `pnpm staging:clean`: removes what staging runs left behind more than a
// day ago (Vercel projects and DNS records, Blob photos, Polar sandbox
// customers, Turso rows), all found by their `stg-` tag.
import { existsSync } from 'node:fs';

import { cleanUp, SETTINGS } from '../e2e-staging/cleanup.ts';
import { checkPrerequisites } from '../e2e-staging/env.ts';

if (existsSync('.env.staging')) process.loadEnvFile('.env.staging');
// A key left blank in the file means unset, so the defaults apply.
for (const [key, value] of Object.entries(process.env)) if (value === '') delete process.env[key];

// The suite's checks of every setting the sweep reads, made again here: the
// sweep runs even when the suite refused to start, and deletes only on a
// target those checks accept.
const refused = checkPrerequisites(process.env, SETTINGS).filter((check) => !check.ok);
if (refused.length > 0) {
  for (const check of refused) console.error(`  [ ] ${check.label}\n        ${check.hint}`);
  console.error(`\n${refused.length} missing. Nothing was swept.`);
  process.exit(1);
}

const before = new Date(Date.now() - 24 * 60 * 60 * 1000);
try {
  const cleaned = await cleanUp({ prefix: 'stg-', before });
  console.log(cleaned.length > 0 ? `Removed:\n  ${cleaned.join('\n  ')}` : 'Nothing older than a day to remove.');
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
