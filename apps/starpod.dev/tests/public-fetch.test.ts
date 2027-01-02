import { afterEach, expect, test, vi } from 'vitest';

import { assertPublic, fetchPublic, NotPublic, TooLarge } from '../src/server/public-fetch';

afterEach(() => {
  vi.unstubAllGlobals();
});

test.each([
  'http://127.0.0.1/feed.xml',
  'http://10.1.2.3/feed.xml',
  'http://169.254.169.254/latest/meta-data/',
  'http://[::1]/feed.xml',
  'http://[::ffff:127.0.0.1]/feed.xml',
  'http://[fd00::1]/feed.xml',
  'file:///etc/passwd',
  'ftp://example.com/feed.xml'
])('refuses %s', async (url) => {
  expect(() => assertPublic(new URL(url))).toThrow(NotPublic);
});

test('lets a public address through', () => {
  expect(() => assertPublic(new URL('https://93.184.216.34/feed.xml'))).not.toThrow();
});

test('refuses a name that resolves to a private address, when it connects', async () => {
  await expect(fetchPublic('http://localhost:4321/feed.xml', { timeout: 5000, maxBytes: 10 })).rejects.toBeInstanceOf(
    NotPublic
  );
});

test('checks every redirect', async () => {
  const fetch = vi.fn(
    async () => new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/' } })
  );
  vi.stubGlobal('fetch', fetch);
  await expect(fetchPublic('https://93.184.216.34/feed.xml', { timeout: 1000, maxBytes: 10 })).rejects.toBeInstanceOf(
    NotPublic
  );
  expect(fetch).toHaveBeenCalledOnce();
});

test('sends the headers it is given', async () => {
  const fetch = vi.fn(async () => new Response(null, { status: 304 }));
  vi.stubGlobal('fetch', fetch);
  const headers = { 'if-none-match': '"1"' };
  await fetchPublic('https://93.184.216.34/art.jpg', { timeout: 1000, maxBytes: 10, headers });
  expect(fetch).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ headers }));
});

test('keeps a no-content response bodiless', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 304 })));
  const response = await fetchPublic('https://93.184.216.34/feed.xml', { timeout: 1000, maxBytes: 10 });
  expect(response.status).toBe(304);
});

test('stops reading past the cap', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('x'.repeat(11))));
  await expect(fetchPublic('https://93.184.216.34/feed.xml', { timeout: 1000, maxBytes: 10 })).rejects.toBeInstanceOf(
    TooLarge
  );
});

test('returns the body under the cap', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('<rss/>', { status: 200 })));
  const response = await fetchPublic('https://93.184.216.34/feed.xml', { timeout: 1000, maxBytes: 10 });
  expect(await response.text()).toBe('<rss/>');
});
