import { afterEach, expect, test, vi } from 'vitest';

import { resendMailer } from '../src/server/platform/resend-mailer';

const mailer = resendMailer('re_test', 'Starpod <signin@mail.starpod.dev>');
const respond = (status: number, body: object) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

afterEach(() => vi.unstubAllGlobals());

test('a brief Resend outage is retried with the same idempotency key, so the link is sent once', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(respond(503, { statusCode: 503, name: 'internal_server_error', message: 'down' }))
    .mockResolvedValueOnce(respond(200, { id: 'email_1' }));
  vi.stubGlobal('fetch', fetch);

  await mailer.sendSignInLink('host@example.com', 'https://starpod.dev/verify?token=a');

  expect(fetch).toHaveBeenCalledTimes(2);
  const keys = fetch.mock.calls.map(([, init]) => new Headers(init.headers).get('idempotency-key'));
  expect(keys[0]).toMatch(/^signin\//);
  expect(keys[1]).toBe(keys[0]);
});

test('a request Resend never answers is given up, and tried again with the same idempotency key', async () => {
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => AbortSignal.abort());
  const fetch = vi.fn().mockImplementation((_url, { signal }: RequestInit) =>
    signal?.aborted ? Promise.reject(signal.reason) : new Promise(() => {})
  );
  vi.stubGlobal('fetch', fetch);

  await expect(mailer.sendSignInLink('host@example.com', 'https://starpod.dev/verify?token=d')).rejects.toThrow('Resend: Unable to fetch');

  expect(new Set(fetch.mock.calls.map(([, init]) => new Headers(init.headers).get('idempotency-key'))).size).toBe(1);
  expect(fetch).toHaveBeenCalledTimes(3);
  // The hourly pass has five minutes for everything.
  expect(timeout.mock.calls.reduce((sum, [ms]) => sum + ms, 0)).toBeLessThanOrEqual(60_000);
  timeout.mockRestore();
});

test('the notice that a site is not updating is one message per failed build, with a one-line subject', async () => {
  const fetch = vi.fn().mockImplementation(async () => respond(200, { id: 'email_1' }));
  vi.stubGlobal('fetch', fetch);
  const notice = { build: 'dpl_1', show: 'The Show\nBcc: x', offline: false, message: 'exit code 1', settingsUrl: 'https://starpod.dev/app/show' };

  await mailer.sendRebuildFailing('host@example.com', notice);
  await mailer.sendRebuildFailing('host@example.com', notice);

  const [first, second] = fetch.mock.calls.map(([, init]) => init);
  const key = (init: RequestInit) => new Headers(init.headers).get('idempotency-key');
  expect(key(first)).toBe('rebuild-failing/dpl_1');
  expect(key(second)).toBe(key(first));
  const sent = JSON.parse(first.body as string);
  expect(sent.subject).toBe('The Show Bcc: x: your website isn’t updating');
  expect(sent.text).toContain('exit code 1');
  expect(sent.text).toContain('https://starpod.dev/app/show');
});

test('the notice for an offline site says it is offline, not that it stays as it was', async () => {
  const fetch = vi.fn().mockImplementation(async () => respond(200, { id: 'email_1' }));
  vi.stubGlobal('fetch', fetch);
  const notice = { build: 'dpl_1', show: 'The Show', message: 'exit code 1', settingsUrl: 'https://starpod.dev/app/show' };

  await mailer.sendRebuildFailing('host@example.com', { ...notice, offline: true });
  await mailer.sendRebuildFailing('host@example.com', { ...notice, offline: false });

  const [offline, live] = fetch.mock.calls.map(([, init]) => JSON.parse(init.body));
  expect(offline.subject).toBe('The Show: your website is still offline');
  expect(offline.text).toContain('stays offline until a build works');
  expect(offline.text).not.toContain('stays as it was');
  expect(live.text).toContain('stays as it was');
});

test('a mistake on our side fails at once instead of retrying', async () => {
  const fetch = vi.fn().mockResolvedValue(respond(422, { statusCode: 422, name: 'invalid_from_address', message: 'bad from' }));
  vi.stubGlobal('fetch', fetch);

  await expect(mailer.sendSignInLink('host@example.com', 'https://starpod.dev/verify?token=b')).rejects.toThrow(
    'Resend: bad from'
  );
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('the email says how long the link lasts', async () => {
  const fetch = vi.fn().mockResolvedValue(respond(200, { id: 'email_2' }));
  vi.stubGlobal('fetch', fetch);

  await mailer.sendSignInLink('host@example.com', 'https://starpod.dev/verify?token=c');

  expect(JSON.parse(fetch.mock.calls[0][1].body).text).toContain('expires in 30 minutes');
});
