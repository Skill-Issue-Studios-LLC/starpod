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
