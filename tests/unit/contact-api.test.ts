import { afterEach, describe, expect, it, vi } from 'vitest';

import { CONTACT_TIMEOUTS_MS } from 'starpod/src/lib/contact';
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

  it('returns structured JSON 500 when the webhook is not configured', async () => {
    const response = await POST(postContext(validForm()));

    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body.error.code).toBe('not_configured');
  });

  it('returns structured JSON 502 when delivery fails', async () => {
    vi.stubEnv('DISCORD_WEBHOOK', 'https://discord.example.com/webhook');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('nope', { status: 500 }))
    );

    const response = await POST(postContext(validForm()));

    expect(response.status).toBe(502);
    const body = await response.json();
    expect(body.error.code).toBe('delivery_failed');
    expect(body.error.hint).toBeTruthy();
  });

  it('does not claim a message was lost when Discord never answers', async () => {
    vi.stubEnv('DISCORD_WEBHOOK', 'https://discord.example.com/webhook');
    const deadline = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal);
    vi.stubGlobal('fetch', (_url: string, { signal }: { signal: AbortSignal }) => {
      queueMicrotask(() => deadline.abort());
      return new Promise((_resolve, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason))
      );
    });

    const response = await POST(postContext(validForm()));
    timeout.mockRestore();

    expect(response.status).toBe(504);
    const body = await response.json();
    expect(body.error.code).toBe('delivery_unconfirmed');
    expect(body.message).toBe('Your message may not have been delivered');
  });

  it('gives up on Discord well before the form gives up on it', () => {
    const { delivery, form } = CONTACT_TIMEOUTS_MS;
    expect(form).toBeGreaterThanOrEqual(delivery + 10_000);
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
