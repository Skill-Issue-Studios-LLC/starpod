import { expect, test, vi } from 'vitest';

// A name that resolves to a private address, as a rebinding one does once
// it has passed a check. The connection's own lookup is the only one, so it
// is what must refuse.
vi.mock('node:dns', async (importOriginal) => {
  const dns = await importOriginal<typeof import('node:dns')>();
  return {
    ...dns,
    lookup: (hostname: string, options: unknown, callback: (...args: unknown[]) => void) =>
      hostname === 'rebind.example'
        ? callback(null, [{ address: '10.0.0.5', family: 4 }])
        : dns.lookup(hostname, options as never, callback as never)
  };
});

test('a host name that resolves to a private address is refused when it connects', async () => {
  const { fetchPublic, NotPublic } = await import('../src/server/public-fetch');
  await expect(fetchPublic('http://rebind.example/feed.xml', { timeout: 5_000, maxBytes: 1_000 })).rejects.toBeInstanceOf(
    NotPublic
  );
});
