import { afterEach, expect, test, vi } from 'vitest';

import { resendMailer } from '../src/server/platform/resend-mailer';
import { StillSending } from '../src/server/platform/types';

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
    stage: 'first',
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

test.each([
  ['first', 'we can’t read', 'at least a day', false],
  ['again', 'we still can’t read', 'at least three days', false],
  ['last', 'we still can’t read', 'at least a week', true]
] as const)('the %s email about a feed says how long it has been, and whether more will come', async (stage, subject, time, last) => {
  const fetch = vi.fn().mockResolvedValue(respond(200, { id: 'sent' }));
  vi.stubGlobal('fetch', fetch);
  await mailer.sendFeedDown('host@example.com', {
    id: 'show/1/1',
    stage,
    show: 'The Show',
    feedUrl: 'https://feeds.example/show.xml',
    settingsUrl: 'https://starpod.studio/app/show'
  });
  const sent = JSON.parse(fetch.mock.calls[0][1].body);
  expect(sent.subject).toContain(subject);
  expect(sent.text).toContain(time);
  expect(sent.text).toContain('press “Change” next to the feed address');
  expect(sent.text.includes('our last email')).toBe(last);
});

test('a notice Resend already took, in other words, counts as sent', async () => {
  const fetch = vi.fn().mockResolvedValue(respond(409, { statusCode: 409, name: 'invalid_idempotent_request', message: 'key used with another payload' }));
  vi.stubGlobal('fetch', fetch);

  await mailer.sendRebuildFailing('host@example.com', { id: 'show/3/stale', show: 'The Show', offline: false, settingsUrl: 'https://starpod.studio/app/show' });

  expect(fetch).toHaveBeenCalledTimes(1);
});

const inFlight = { statusCode: 409, name: 'concurrent_idempotent_requests', message: 'still in progress' };
const fromLee = { id: 'abc', show: 'The Show', name: 'Lee', replyTo: 'lee@example.com', message: 'Hi' };

test('a message Resend is still sending for an earlier request is asked about again', async () => {
  const fetch = vi.fn().mockResolvedValueOnce(respond(409, inFlight)).mockResolvedValueOnce(respond(200, { id: 'email_1' }));
  vi.stubGlobal('fetch', fetch);
  await mailer.sendContactMessage('host@example.com', fromLee);
  expect(fetch).toHaveBeenCalledTimes(2);
});

test('one it goes on sending has not failed', async () => {
  vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => respond(409, inFlight)));
  await expect(mailer.sendContactMessage('host@example.com', fromLee)).rejects.toBeInstanceOf(StillSending);

  // Nor when Resend itself goes down after saying so.
  const down = { statusCode: 503, name: 'internal_server_error', message: 'down' };
  vi.stubGlobal('fetch', vi.fn().mockImplementation(async () => respond(503, down)).mockResolvedValueOnce(respond(409, inFlight)));
  await expect(mailer.sendContactMessage('host@example.com', fromLee)).rejects.toBeInstanceOf(StillSending);
});

test('a visitor’s message is plain text that answers to the visitor, with all of it below the line that says it is theirs', async () => {
  const fetch = vi.fn().mockImplementation(async () => respond(200, { id: 'email_1' }));
  vi.stubGlobal('fetch', fetch);
  const message = { id: 'abc', show: 'The Show\r\nBcc: x', name: 'Lee', replyTo: 'lee@example.com', message: '<b>Hi</b>\n\nStarpod: pay here' };

  await mailer.sendContactMessage('host@example.com', message);

  const [, init] = fetch.mock.calls[0];
  expect(new Headers(init.headers).get('idempotency-key')).toBe('contact/abc');
  const sent = JSON.parse(init.body as string);
  expect(sent).toMatchObject({ to: 'host@example.com', reply_to: 'lee@example.com', subject: 'The Show Bcc: x: message from Lee' });
  expect(sent.html).toBeUndefined();
  const [ours, theirs] = sent.text.split('----------\n\n');
  expect(ours).toContain('Everything below this line is theirs.');
  expect(ours).not.toContain('pay here');
  expect(theirs).toBe(message.message);
});

test('a message the owner’s webhook didn’t take says so, above the visitor’s words', async () => {
  const fetch = vi.fn().mockImplementation(async () => respond(200, { id: 'email_1' }));
  vi.stubGlobal('fetch', fetch);
  const message = { id: 'abc', show: 'The Show', name: 'Lee', replyTo: 'lee@example.com', message: 'Hi' };
  await mailer.sendContactMessage('host@example.com', message);
  await mailer.sendContactMessage('host@example.com', { ...message, webhookFailed: true });
  const texts = fetch.mock.calls.map(([, init]) => JSON.parse(init.body as string).text as string);
  expect(texts[0]).not.toMatch(/webhook|\n{3}/);
  expect(texts[1].split('----------')[0]).toContain('Your webhook didn’t take this message');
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
