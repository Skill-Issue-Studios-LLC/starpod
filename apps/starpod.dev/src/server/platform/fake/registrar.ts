import { usd, type Usd } from '../../model';
import type { Registrar } from '../types';
import { readJson, updateJson } from './files';

const FILE = '.data/fake-registrar.json';
const REGISTER_MS = 4000;

const PRICES: Record<string, number> = { com: 11.25, fm: 89, dev: 13, co: 25 };
/**
 * Every name is free unless it starts with "taken". Names starting with
 * "repriced" cost $5 more at purchase than search quoted.
 */
const priceOf = (name: string): Usd | null =>
  name.startsWith('taken') ? null : usd(PRICES[name.split('.').pop() ?? ''] ?? 20);

type Orders = Record<string, { name: string; createdAt: number }>;

export const fakeRegistrar: Registrar = {
  async search(names) {
    return names.map((name) => {
      const price = priceOf(name);
      return price === null
        ? { name, available: false }
        : { name, available: true, price, renewalPrice: price };
    });
  },
  async buy(name, _years, expectedPrice) {
    if (priceOf(name) === null) {
      return { ok: false, reason: 'unavailable', message: `${name} is taken` };
    }
    // It charges what search quoted, its own or the real registrar's when
    // it stands in for real purchases. "repriced…" names cost more by the
    // time we buy: the race the expected price guards against.
    const price = name.startsWith('repriced') ? usd(expectedPrice + 5) : expectedPrice;
    if (price !== expectedPrice) {
      return {
        ok: false,
        reason: 'price_mismatch',
        message: `${name} costs ${price}, not ${expectedPrice}`
      };
    }
    const orderId = `ord_${crypto.randomUUID().slice(0, 8)}`;
    updateJson<Orders>(FILE, {}, (orders) => ({
      ...orders,
      [orderId]: { name, createdAt: Date.now() }
    }));
    return { ok: true, orderId };
  },
  async orderStatus(orderId) {
    const order = readJson<Orders>(FILE, {})[orderId];
    if (!order) return { state: 'failed', reason: 'unknown order' };
    return Date.now() - order.createdAt < REGISTER_MS
      ? { state: 'pending' }
      : { state: 'completed' };
  }
};
