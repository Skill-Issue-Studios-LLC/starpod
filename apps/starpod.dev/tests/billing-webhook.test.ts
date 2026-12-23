import { beforeEach, expect, test, vi } from 'vitest';

import { onFirstCall } from '../src/server/platform/on-first-call';

const state = vi.hoisted(() => ({
  load: undefined as undefined | (() => Promise<unknown>)
}));

vi.mock('../src/server/billing', () => ({ handleBillingEvent: vi.fn() }));
vi.mock('../src/server/platform', () => ({
  platform: {
    get billing() {
      return billing;
    }
  }
}));

let billing: object;

beforeEach(() => {
  billing = onFirstCall(
    () =>
      state.load!() as Promise<{
        parseWebhook(request: Request): Promise<null>;
      }>
  );
});

const deliver = async () => {
  const { POST } = await import('../src/pages/api/billing/webhook');
  const request = new Request('https://starpod.dev/api/billing/webhook', {
    method: 'POST',
    body: '{}'
  });
  return (POST as (context: { request: Request }) => Promise<Response>)({
    request
  });
};

test('an event that arrives while Polar cannot load gets a 503, so Polar sends it again', async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  state.load = async () => {
    throw new Error('module failed to load');
  };
  expect((await deliver()).status).toBe(503);
});

test('a delivery whose signature fails still gets a 400', async () => {
  state.load = async () => ({
    parseWebhook: async () => {
      throw new Error('bad signature');
    }
  });
  expect((await deliver()).status).toBe(400);
});
