import { afterEach, describe, expect, it, vi } from 'vitest';

import { ALL, POST } from 'starpod/src/pages/api/contact';

type ApiContext = Parameters<typeof POST>[0];

function postContext(body: FormData | string): ApiContext {
  const request = new Request('http://localhost/api/contact', {
    method: 'POST',
    body
  });
  return { request } as ApiContext;
}

function validForm(): FormData {
  const form = new FormData();
  form.set('name', 'Test Person');
  form.set('email', 'test@example.com');
  form.set('message', 'Hello!');
  return form;
}

describe('contact API', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('returns structured JSON 400 when fields are missing', async () => {
    const form = new FormData();
    form.set('name', 'Only Name');

    const response = await POST(postContext(form));
    expect(response.status).toBe(400);
    expect(response.headers.get('Content-Type')).toContain('application/json');

    const body = await response.json();
    expect(body.error.code).toBe('missing_fields');
    expect(body.error.message).toContain('email');
    expect(body.error.message).toContain('message');
    expect(body.error.hint).toBeTruthy();
  });

  it('counts a field of only spaces as missing', async () => {
    const form = validForm();
    form.set('message', '  \n ');

    const response = await POST(postContext(form));
    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error.code).toBe('missing_fields');
    expect(body.error.message).toBe('Missing required fields: message');
  });

  it('delivers a long message in the embed description, inside Discord limits', async () => {
    vi.stubEnv('DISCORD_WEBHOOK', 'https://discord.example.com/webhook');
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response('ok', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const form = validForm();
    const message = 'a'.repeat(4000);
    form.set('message', message);
    form.set('name', 'n'.repeat(100));

    const response = await POST(postContext(form));

    expect(response.status).toBe(200);
    const [embed] = JSON.parse(fetchMock.mock.calls[0][1].body).embeds;
    expect(embed.description).toBe(message);
    expect(embed.description.length).toBeLessThanOrEqual(4096);
    for (const { name, value } of embed.fields) {
      expect(name.length).toBeLessThanOrEqual(256);
      expect(value.length).toBeLessThanOrEqual(1024);
    }
    const total =
      embed.title.length +
      embed.description.length +
      embed.fields.reduce(
        (sum: number, { name, value }: { name: string; value: string }) =>
          sum + name.length + value.length,
        0
      );
    expect(total).toBeLessThanOrEqual(6000);
  });

  it('counts a posted CRLF line break as one character, as the form does', async () => {
    vi.stubEnv('DISCORD_WEBHOOK', 'https://discord.example.com/webhook');
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response('ok', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const form = validForm();
    const line = 'a'.repeat(99);
    form.set('message', Array(40).fill(line).join('\r\n'));

    const response = await POST(postContext(form));

    expect(response.status).toBe(200);
    const [embed] = JSON.parse(fetchMock.mock.calls[0][1].body).embeds;
    expect(embed.description).toBe(Array(40).fill(line).join('\n'));
  });

  it.each([
    ['message', 4001, 'Your message is too long. Keep it to 4,000 characters.'],
    ['name', 101, 'Your name is too long. Keep it to 100 characters.'],
    ['email', 255, 'Your email is too long. Keep it to 254 characters.']
  ])('returns a 400 the form can show when the %s is too long', async (key, length, text) => {
    vi.stubEnv('DISCORD_WEBHOOK', 'https://discord.example.com/webhook');
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const form = validForm();
    form.set(key, 'x'.repeat(length));

    const response = await POST(postContext(form));

    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.error.code).toBe('field_too_long');
    expect(body.message).toBe(text);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  const WEBHOOK = 'https://discord.example.com/api/webhooks/1/s3cret';
  /** Posts the form; gives the answer's body and what the server logged. */
  async function failedPost() {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await POST(postContext(validForm()));
    const logged = log.mock.calls.flat().map(String).join('\n');
    log.mockRestore();
    const text = await response.text();
    for (const secret of [
      's3cret',
      'discord.example.com',
      'Test Person',
      'test@example.com',
      'Hello!'
    ]) {
      expect(logged + text).not.toContain(secret);
    }
    return { status: response.status, body: JSON.parse(text), logged };
  }

  it('tells the visitor where else to go, and the owner why, when the webhook is not set', async () => {
    vi.stubEnv('DISCORD_WEBHOOK', '');
    const { status, body, logged } = await failedPost();

    expect(status).toBe(500);
    expect(body.error.code).toBe('not_configured');
    expect(body.message).toContain('“Hosted by”');
    expect(body.message).not.toContain('DISCORD_WEBHOOK');
    expect(body.error.hint).toContain('DISCORD_WEBHOOK');
    expect(logged).toMatch(/^\[starpod\] .*DISCORD_WEBHOOK is not set/);
  });

  it.each([
    [
      'Discord refuses it',
      () => Promise.resolve(new Response('nope', { status: 404 })),
      '404'
    ],
    [
      'the network fails',
      () =>
        Promise.reject(
          new TypeError(`fetch failed: ${WEBHOOK}`, {
            cause: Object.assign(new Error(WEBHOOK), { code: 'ENOTFOUND' })
          })
        ),
      'ENOTFOUND'
    ],
    [
      'the URL is not one',
      () => Promise.reject(new TypeError(`Failed to parse URL from ${WEBHOOK}`)),
      'TypeError'
    ]
  ])('tells the visitor and the owner when %s', async (_, answer, reason) => {
    vi.stubEnv('DISCORD_WEBHOOK', WEBHOOK);
    vi.stubGlobal('fetch', vi.fn().mockImplementation(answer));
    const { status, body, logged } = await failedPost();

    expect(status).toBe(502);
    expect(body.error.code).toBe('delivery_failed');
    expect(body.message).toContain('Try again in a few minutes');
    expect(body.error.hint).toBeTruthy();
    expect(logged).toMatch(/^\[starpod\] /);
    expect(logged).toContain(reason);
    expect(logged).toContain('DISCORD_WEBHOOK');
  });

  it('does not claim a message was lost when Discord never answers', async () => {
    vi.stubEnv('DISCORD_WEBHOOK', WEBHOOK);
    const deadline = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
    vi.stubGlobal('fetch', (_url: string, { signal }: { signal: AbortSignal }) => {
      queueMicrotask(() => deadline.abort());
      return new Promise((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason))
      );
    });

    const { status, body, logged } = await failedPost();
    timeout.mockRestore();

    expect(status).toBe(504);
    expect(body.error.code).toBe('delivery_unconfirmed');
    expect(body.message).toBe('Your message may not have been delivered');
    expect(body.error.hint).toContain('“Hosted by”');
    expect(logged).toMatch(/^\[starpod\] .*may still have arrived/);
  });

  it('returns JSON success when delivery works', async () => {
    vi.stubEnv('DISCORD_WEBHOOK', 'https://discord.example.com/webhook');
    const fetchMock = vi
      .fn()
      .mockResolvedValue(new Response('ok', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);

    const response = await POST(postContext(validForm()));

    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toContain('application/json');
    const body = await response.json();
    expect(body.message).toContain('Thanks');
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('returns structured JSON 405 with Allow header for other methods', async () => {
    const response = await ALL({
      request: new Request('http://localhost/api/contact', { method: 'GET' })
    } as ApiContext);

    expect(response.status).toBe(405);
    expect(response.headers.get('Allow')).toBe('POST');
    const body = await response.json();
    expect(body.error.code).toBe('method_not_allowed');
  });
});
