// `pnpm test:staging [playwright args]`: the real-services suite. Loads
// .env.staging, checks every prerequisite and prints what is missing, then
// starts `polar webhook listen` forwarding the sandbox's webhooks to the app
// and runs playwright.staging.config.ts, whose webServer starts the app with
// this environment.
import { execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';

import { checkPrerequisites, polarCliEnv } from '../e2e-staging/env.ts';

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

const port = process.env.STAGING_PORT || '4335';
// The time and a random part: a local run and a CI run started in the same
// millisecond on one staging deployment still get tags of their own.
const runId = `${Date.now().toString(36)}${randomBytes(3).toString('hex')}`;
// Polar's sandbox, always: the CLI and the app both read POLAR_ENVIRONMENT.
// The CLI gets only its own settings, not the suite's other credentials.
const cliEnv = polarCliEnv(process.env);
// The CLI signs what it forwards with a secret it can print up front.
const webhookSecret =
  process.env.POLAR_WEBHOOK_SECRET ||
  execFileSync('polar', ['webhook', 'listen', '--print-secret'], { encoding: 'utf8', env: cliEnv }).trim();

const env = {
  ...process.env,
  POLAR_ENVIRONMENT: 'sandbox',
  STAGING_RUN_ID: runId,
  STAGING_PORT: port,
  POLAR_WEBHOOK_SECRET: webhookSecret
};
console.log(`\nRun ${runId}: everything it creates is tagged stg-${runId}-.\n`);

const listen = spawn('polar', ['webhook', 'listen', `http://localhost:${port}/api/billing/webhook`], {
  stdio: ['ignore', 'inherit', 'inherit'],
  env: { ...cliEnv, POLAR_WEBHOOK_SECRET: webhookSecret }
});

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
