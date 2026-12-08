import { afterEach, expect, test, vi } from 'vitest';

import { usd } from '../src/server/model';
import type { Contact } from '../src/server/platform/types';

// Which registrar src/server/platform composes from the environment: search
// follows VERCEL_TOKEN, buying also needs REGISTRAR_PURCHASES=live.
const contact = {
  firstName: 'Ada',
  lastName: 'Lovelace',
  email: 'ada@example.com',
  phone: '+14155550123',
  address1: '1 Main Street',
  city: 'San Francisco',
  state: 'CA',
  zip: '94107',
  country: 'US'
} satisfies Contact;

const searchReply = {
  results: [{ domain: 'stagingcheck.com', available: true, price: 11.9, renewalPrice: 11.9 }]
};

async function registrarWith(env: Record<string, string | undefined>) {
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  const fetch = vi.fn(async (url: string | URL | Request) =>
    String(url).endsWith('/search')
      ? Response.json(searchReply)
      : Response.json({ orderId: 'ord_real' })
  );
  vi.stubGlobal('fetch', fetch);
  vi.resetModules();
  const { platform } = await import('../src/server/platform');
  const calls = () => fetch.mock.calls.map(([url]) => String(url));
  return { registrar: platform.registrar, calls };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

test('with a Vercel token alone, search is real and buying is fake', async () => {
  const { registrar, calls } = await registrarWith({
    VERCEL_TOKEN: 'token',
    REGISTRAR_PURCHASES: undefined
  });

  const [quote] = await registrar.search(['stagingcheck.com']);
  expect(quote).toEqual({ name: 'stagingcheck.com', available: true, price: 11.9, renewalPrice: 11.9 });
  expect(calls()).toEqual(['https://api.vercel.com/v1/registrar/domains/search']);

  // The fake takes the order at the real quote, which its own table does not know.
  const bought = await registrar.buy('stagingcheck.com', 1, usd(11.9), contact);
  expect(bought).toEqual({ ok: true, orderId: expect.stringMatching(/^ord_/) });
  expect(bought.ok && bought.orderId).not.toBe('ord_real');
  expect(await registrar.orderStatus(bought.ok ? bought.orderId : '')).toEqual({ state: 'pending' });
  expect(calls()).toHaveLength(1);
});

test('REGISTRAR_PURCHASES=live buys through Vercel', async () => {
  const { registrar, calls } = await registrarWith({
    VERCEL_TOKEN: 'token',
    REGISTRAR_PURCHASES: 'live'
  });

  expect(await registrar.buy('stagingcheck.com', 1, usd(11.9), contact)).toEqual({
    ok: true,
    orderId: 'ord_real'
  });
  expect(calls()).toEqual(['https://api.vercel.com/v1/registrar/domains/stagingcheck.com/buy']);
});

test('any other REGISTRAR_PURCHASES value keeps buying fake', async () => {
  const { registrar, calls } = await registrarWith({
    VERCEL_TOKEN: 'token',
    REGISTRAR_PURCHASES: 'true'
  });

  expect((await registrar.buy('stagingcheck.com', 1, usd(11.9), contact)).ok).toBe(true);
  expect(calls()).toEqual([]);
});

test('without a Vercel token, everything is fake, even with purchases on', async () => {
  const { registrar, calls } = await registrarWith({
    VERCEL_TOKEN: undefined,
    REGISTRAR_PURCHASES: 'live'
  });

  const [quote] = await registrar.search(['stagingcheck.com']);
  expect(quote).toEqual({ name: 'stagingcheck.com', available: true, price: 11.25, renewalPrice: 11.25 });
  expect((await registrar.buy('stagingcheck.com', 1, usd(11.25), contact)).ok).toBe(true);
  expect(calls()).toEqual([]);
});
