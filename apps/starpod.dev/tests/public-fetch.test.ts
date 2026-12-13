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
  'http://localhost:4321/feed.xml',
  'file:///etc/passwd',
  'ftp://example.com/feed.xml'
])('refuses %s', async (url) => {
  await expect(assertPublic(new URL(url))).rejects.toBeInstanceOf(NotPublic);
});

test('lets a public address through', async () => {
  await expect(assertPublic(new URL('https://93.184.216.34/feed.xml'))).resolves.toBeUndefined();
});

test('checks every redirect', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/' } }))
  );
  await expect(fetchPublic('https://93.184.216.34/feed.xml', { timeout: 1000, maxBytes: 10 })).rejects.toBeInstanceOf(
    NotPublic
  );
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
