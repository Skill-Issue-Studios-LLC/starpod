import { expect, test } from 'vitest';

import { assertProductionEnv } from '../src/server/platform/production-env';

const real = {
  VERCEL_ENV: 'production',
  BETTER_AUTH_SECRET: 's',
  BETTER_AUTH_URL: 'https://starpod.studio',
  BLOB_READ_WRITE_TOKEN: 'b',
  CRON_SECRET: 'c',
  POLAR_ACCESS_TOKEN: 'p',
  POLAR_ENVIRONMENT: 'production',
  POLAR_WEBHOOK_SECRET: 'w',
  RESEND_API_KEY: 'r',
  TURSO_AUTH_TOKEN: 't',
  TURSO_DATABASE_URL: 'libsql://db',
  VERCEL_TEAM_ID: 'team',
  VERCEL_TOKEN: 'v'
};

test('production runs with every system real', () => {
  expect(() => assertProductionEnv(real)).not.toThrow();
});

test('production refuses a fake, naming its key', () => {
  expect(() => assertProductionEnv({ ...real, POLAR_ACCESS_TOKEN: undefined })).toThrow(
    /POLAR_ACCESS_TOKEN is not set/
  );
});

test("production refuses Polar's sandbox", () => {
  expect(() => assertProductionEnv({ ...real, POLAR_ENVIRONMENT: undefined })).toThrow(/POLAR_ENVIRONMENT/);
});

test('production refuses fetching private addresses', () => {
  expect(() => assertProductionEnv({ ...real, FETCH_PRIVATE_ADDRESSES: '1' })).toThrow(/FETCH_PRIVATE_ADDRESSES/);
});

test('previews and local dev may run on fakes', () => {
  expect(() => assertProductionEnv({ VERCEL_ENV: 'preview' })).not.toThrow();
  expect(() => assertProductionEnv({})).not.toThrow();
});
