import { afterEach, expect, test, vi } from 'vitest';

import { resendMailer } from '../src/server/platform/resend-mailer';

const mailer = resendMailer('re_test', 'Starpod <signin@mail.starpod.studio>');
const respond = (status: number, body: object) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

afterEach(() => vi.unstubAllGlobals());

test('a brief Resend outage is retried with the same idempotency key, so the link is sent once', async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(respond(503, { statusCode: 503, name: 'internal_server_error', message: 'down' }))
    .mockResolvedValueOnce(respond(200, { id: 'email_1' }));
  vi.stubGlobal('fetch', fetch);

  await mailer.sendSignInLink('host@example.com', 'https://starpod.studio/verify?token=a');

  expect(fetch).toHaveBeenCalledTimes(2);
  const keys = fetch.mock.calls.map(([, init]) => new Headers(init.headers).get('idempotency-key'));
  expect(keys[0]).toMatch(/^signin\//);
  expect(keys[1]).toBe(keys[0]);
});

test('a request Resend never answers is given up, and tried again with the same idempotency key', async () => {
  // Twenty seconds pass while Resend has the request.
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 5);
    return controller.signal;
  });
  // A signal that ran out before its request was made ends nothing here.
  const fetch = vi.fn().mockImplementation((_url, { signal }: RequestInit) =>
    new Promise((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason)))
  );
  vi.stubGlobal('fetch', fetch);

  await expect(mailer.sendSignInLink('host@example.com', 'https://starpod.studio/verify?token=d')).rejects.toThrow('Resend: Unable to fetch');

  expect(new Set(fetch.mock.calls.map(([, init]) => new Headers(init.headers).get('idempotency-key'))).size).toBe(1);
  expect(fetch).toHaveBeenCalledTimes(3);
  expect(timeout.mock.calls).toEqual([[20_000], [20_000], [20_000]]);
  timeout.mockRestore();
});

test('the notice that a site is not updating is one message under its name, with a one-line subject', async () => {
  const fetch = vi.fn().mockImplementation(async () => respond(200, { id: 'email_1' }));
  vi.stubGlobal('fetch', fetch);
  const notice = { id: 'show/3/stale', show: 'The Show\nBcc: x', offline: false, settingsUrl: 'https://starpod.studio/app/show' };

  await mailer.sendRebuildFailing('host@example.com', notice);
  await mailer.sendRebuildFailing('host@example.com', notice);

  const [first, second] = fetch.mock.calls.map(([, init]) => init);
  const key = (init: RequestInit) => new Headers(init.headers).get('idempotency-key');
  expect(key(first)).toBe('rebuild-failing/show/3/stale');
  expect(key(second)).toBe(key(first));
  const sent = JSON.parse(first.body as string);
  expect(sent.subject).toBe('The Show Bcc: x: your website isn’t updating');
  expect(sent.text).toContain('https://starpod.studio/app/show');
});

test('the notice for an offline site says it is offline, not that it stays as it was', async () => {
  const fetch = vi.fn().mockImplementation(async () => respond(200, { id: 'email_1' }));
  vi.stubGlobal('fetch', fetch);
  const notice = { id: 'show/3/stale', show: 'The Show', settingsUrl: 'https://starpod.studio/app/show' };

  await mailer.sendRebuildFailing('host@example.com', { ...notice, offline: true });
  await mailer.sendRebuildFailing('host@example.com', { ...notice, offline: false });

  const [offline, live] = fetch.mock.calls.map(([, init]) => JSON.parse(init.body));
  expect(offline.subject).toBe('The Show: your website is still offline');
  expect(offline.text).toContain('stays offline until a build works');
  expect(offline.text).not.toContain('stays as it was');
  expect(live.text).toContain('stays as it was');
});

test('the notice that a feed is down is one message under its name, and gives the address and what is wrong with it', async () => {
  const fetch = vi.fn().mockImplementation(async () => respond(200, { id: 'email_1' }));
  vi.stubGlobal('fetch', fetch);

  await mailer.sendFeedDown('host@example.com', {
    id: 'show/1',
    show: 'The Show\nBcc: x',
    feedUrl: 'https://feeds.example/show.xml',
    found: 'It answers with an error (503).',
    settingsUrl: 'https://starpod.studio/app/show'
  });

  const [, init] = fetch.mock.calls[0];
  expect(new Headers(init.headers).get('idempotency-key')).toBe('feed-down/show/1');
  const { subject, text } = JSON.parse(init.body);
  expect(subject).toBe('The Show Bcc: x: we can’t read your podcast feed');
  expect(text).toContain('https://feeds.example/show.xml\nIt answers with an error (503).');
  expect(text).toContain('The site stays online as it is.');
  expect(text).toContain('https://starpod.studio/app/show');
});

test('a notice Resend already took, in other words, counts as sent', async () => {
  const fetch = vi.fn().mockResolvedValue(respond(409, { statusCode: 409, name: 'invalid_idempotent_request', message: 'key used with another payload' }));
  vi.stubGlobal('fetch', fetch);

  await mailer.sendRebuildFailing('host@example.com', { id: 'show/3/stale', show: 'The Show', offline: false, settingsUrl: 'https://starpod.studio/app/show' });

  expect(fetch).toHaveBeenCalledTimes(1);
});

test('a mistake on our side fails at once instead of retrying', async () => {
  const fetch = vi.fn().mockResolvedValue(respond(422, { statusCode: 422, name: 'invalid_from_address', message: 'bad from' }));
  vi.stubGlobal('fetch', fetch);

  await expect(mailer.sendSignInLink('host@example.com', 'https://starpod.studio/verify?token=b')).rejects.toThrow(
    'Resend: bad from'
  );
  expect(fetch).toHaveBeenCalledTimes(1);
});

test('the email says how long the link lasts', async () => {
  const fetch = vi.fn().mockResolvedValue(respond(200, { id: 'email_2' }));
  vi.stubGlobal('fetch', fetch);

  await mailer.sendSignInLink('host@example.com', 'https://starpod.studio/verify?token=c');

  expect(JSON.parse(fetch.mock.calls[0][1].body).text).toContain('expires in 30 minutes');
});
