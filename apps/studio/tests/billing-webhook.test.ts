import { beforeEach, expect, test, vi } from 'vitest';

import { onFirstCall } from '../src/server/platform/on-first-call';
import { BadSignature } from '../src/server/platform/types';

const event = { showId: 's1', subscriptionId: 'sub_1', changes: [] };
const state = vi.hoisted(() => ({
  parseWebhook: undefined as undefined | (() => Promise<unknown>),
  handled: [] as string[],
  sync: undefined as undefined | (() => Promise<void>)
}));

vi.mock('../src/server/billing', () => ({
  handleBillingEvent: async ({ showId }: { showId: string }) => void state.handled.push(showId),
  syncAfterBilling: () => state.sync!()
}));
vi.mock('../src/server/platform', () => ({
  platform: {
    get billing() {
      return billing;
    }
  }
}));

let billing: object;
let load: () => Promise<{ parseWebhook(): Promise<unknown> }>;

beforeEach(() => {
  vi.restoreAllMocks();
  state.handled = [];
  state.sync = async () => {};
  state.parseWebhook = async () => event;
  load = async () => ({ parseWebhook: () => state.parseWebhook!() });
  billing = onFirstCall(() => load());
});

const deliver = async () => {
  const { POST } = await import('../src/pages/api/billing/webhook');
  const request = new Request('https://starpod.studio/api/billing/webhook', { method: 'POST', body: '{}' });
  return (POST as (context: { request: Request }) => Promise<Response>)({ request });
};

test('an event that arrives while Polar cannot load gets a logged 503', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  load = async () => {
    throw new Error('module failed to load');
  };
  expect((await deliver()).status).toBe(503);
  expect(error).toHaveBeenCalledOnce();
});

test('a signed event whose Polar lookup fails gets a logged 503, not a bad signature', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  state.parseWebhook = async () => {
    throw new Error('Polar API: 500');
  };
  expect((await deliver()).status).toBe(503);
  expect(error).toHaveBeenCalledOnce();
  expect(state.handled).toEqual([]);
});

test('a delivery whose signature fails gets a logged 400', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  state.parseWebhook = async () => {
    throw new BadSignature('No matching signature found');
  };
  expect((await deliver()).status).toBe(400);
  expect(warn).toHaveBeenCalledOnce();
});

test('it answers once the plan is saved, while the site still follows, kept alive on Vercel', async () => {
  const kept: Promise<unknown>[] = [];
  const context = Symbol.for('@vercel/request-context');
  Object.assign(globalThis, { [context]: { get: () => ({ waitUntil: (work: Promise<unknown>) => kept.push(work) }) } });
  let finish = () => {};
  state.sync = () => new Promise<void>((resolve) => (finish = resolve));
  try {
    expect((await deliver()).status).toBe(204);
  } finally {
    Reflect.deleteProperty(globalThis, context);
  }
  expect(state.handled).toEqual(['s1']);
  expect(kept).toHaveLength(1);
  finish();
  await kept[0];
});
