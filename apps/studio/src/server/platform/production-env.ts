// Each system falls back to its fake when its key is missing, and a fake
// checkout pays at once. A production deployment (VERCEL_ENV=production)
// therefore runs only with every system real and Polar taking real money.
const REQUIRED = [
  'BETTER_AUTH_SECRET',
  'BETTER_AUTH_URL',
  'BLOB_READ_WRITE_TOKEN',
  'CRON_SECRET',
  'POLAR_ACCESS_TOKEN',
  'POLAR_WEBHOOK_SECRET',
  'RESEND_API_KEY',
  'TURSO_AUTH_TOKEN',
  'TURSO_DATABASE_URL',
  'VERCEL_TEAM_ID',
  'VERCEL_TOKEN'
] as const;

/** Throws, naming what to set, if a production deployment would run a fake. */
export function assertProductionEnv(env: Record<string, string | undefined>): void {
  if (env.VERCEL_ENV !== 'production') return;
  const problems = REQUIRED.filter((name) => !env[name]).map((name) => `${name} is not set`);
  if (env.POLAR_ENVIRONMENT !== 'production') {
    problems.push(`POLAR_ENVIRONMENT is ${JSON.stringify(env.POLAR_ENVIRONMENT ?? '')}, not "production"`);
  }
  if (env.FETCH_PRIVATE_ADDRESSES) {
    problems.push('FETCH_PRIVATE_ADDRESSES is set, which lets feeds reach private addresses');
  }
  if (problems.length > 0) {
    throw new Error(`Starpod Studio won't run in production on fakes or Polar's sandbox: ${problems.join('; ')}.`);
  }
}
