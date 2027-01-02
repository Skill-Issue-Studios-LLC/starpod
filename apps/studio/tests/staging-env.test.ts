import { expect, test } from 'vitest';

import { checkPrerequisites } from '../e2e-staging/env';

const refusal = (url: string) =>
  checkPrerequisites({ TURSO_DATABASE_URL: url }, ['TURSO_DATABASE_URL'])[0];

test('the staging database URL keeps TLS on', () => {
  expect(refusal('libsql://starpod.turso.io').ok).toBe(true);
  expect(refusal('libsql://starpod.turso.io?tls=1').ok).toBe(true);
  for (const url of [
    'http://starpod.turso.io',
    'libsql://starpod.turso.io:8080?tls=0',
    // libSQL reads the last tls= given.
    'libsql://example.com:8080?tls=1&tls=0',
    'libsql://example.com?tls=false',
    // Unparseable here, but libSQL takes it, as plain HTTP.
    'libsql://[example.com]:8080?tls=0'
  ]) {
    expect(refusal(url), url).toMatchObject({ ok: false });
  }
});
