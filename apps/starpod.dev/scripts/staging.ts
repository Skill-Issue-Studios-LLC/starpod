// `pnpm test:staging [playwright args]`: the real-services suite. Loads
// .env.staging, checks every prerequisite and prints what is missing, then
// starts `stripe listen` forwarding to the app and runs
// playwright.staging.config.ts, whose webServer starts the app with this
// environment.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

import { checkPrerequisites } from '../e2e-staging/env.ts';

const ENV_FILE = '.env.staging';
if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);
// A key left blank in the file means unset, so the defaults apply.
for (const [key, value] of Object.entries(process.env)) if (value === '') delete process.env[key];

const checks = checkPrerequisites(process.env);
const missing = checks.filter((check) => !check.ok);
console.log(`Staging prerequisites (${ENV_FILE}${existsSync(ENV_FILE) ? '' : ', not found: copy .env.staging.example'}):`);
for (const check of checks) {
  console.log(`  [${check.ok ? 'x' : ' '}] ${check.label}${check.ok ? '' : `\n        ${check.hint}`}`);
}
if (missing.length > 0) {
  console.error(`\n${missing.length} missing. Nothing was started.`);
  process.exit(1);
}

if (process.env.REGISTRAR_PURCHASES) {
  console.warn(`\nIgnoring REGISTRAR_PURCHASES=${process.env.REGISTRAR_PURCHASES}: staging never buys domains.`);
  delete process.env.REGISTRAR_PURCHASES;
}

const port = process.env.STAGING_PORT || '4335';
const runId = Date.now().toString(36);
const apiKey = process.env.STRIPE_SECRET_KEY!;
// The CLI's signing secret is fixed per account, so it can be asked for up front.
const webhookSecret =
  process.env.STRIPE_WEBHOOK_SECRET ||
  execFileSync('stripe', ['listen', '--api-key', apiKey, '--print-secret'], { encoding: 'utf8' }).trim();

const env = { ...process.env, STAGING_RUN_ID: runId, STAGING_PORT: port, STRIPE_WEBHOOK_SECRET: webhookSecret };
console.log(`\nRun ${runId}: everything it creates is tagged stg-${runId}-.\n`);

const listen = spawn(
  'stripe',
  [
    'listen',
    '--api-key',
    apiKey,
    '--events',
    'checkout.session.completed,customer.subscription.updated,customer.subscription.deleted',
    '--forward-to',
    `localhost:${port}/api/stripe/webhook`
  ],
  { stdio: ['ignore', 'inherit', 'inherit'], env }
);

const suite = spawn(
  'pnpm',
  ['exec', 'playwright', 'test', '-c', 'playwright.staging.config.ts', ...process.argv.slice(2)],
  { stdio: 'inherit', env }
);

const stop = () => {
  suite.kill('SIGINT');
  listen.kill();
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
suite.on('exit', (code) => {
  listen.kill();
  process.exit(code ?? 1);
});
