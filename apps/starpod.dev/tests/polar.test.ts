import { createHmac } from 'node:crypto';

import { expect, test } from 'vitest';

import { polarBilling } from '../src/server/platform/polar-billing';

// Polar's webhooks, signed the way Polar signs them (Standard Webhooks:
// HMAC-SHA256 of "<id>.<timestamp>.<body>" with the secret's base64 key).
const secret = `whsec_${Buffer.from('a test signing key').toString('base64')}`;
const billing = polarBilling({ accessToken: 'unused', webhookSecret: secret, environment: 'sandbox' });

function delivery(payload: object, signingSecret = secret) {
  const body = JSON.stringify(payload);
  const id = 'msg_1';
  const timestamp = Math.floor(Date.now() / 1000);
  const key = Buffer.from(signingSecret.slice('whsec_'.length), 'base64');
  const signature = createHmac('sha256', key).update(`${id}.${timestamp}.${body}`).digest('base64');
  return new Request('http://localhost/api/billing/webhook', {
    method: 'POST',
    headers: { 'webhook-id': id, 'webhook-timestamp': String(timestamp), 'webhook-signature': `v1,${signature}` },
    body
  });
}

const subscription = (type: string, metadata: object = { showId: 's1' }) => ({
  type,
  timestamp: new Date().toISOString(),
  data: { id: 'sub_1', status: 'active', customer_id: 'cus_1', metadata }
});

test('a paid, failed or ended subscription moves that show’s plan', async () => {
  expect(await billing.parseWebhook(delivery(subscription('subscription.active')))).toEqual({
    showId: 's1',
    change: { type: 'subscribed', subscriptionId: 'sub_1' }
  });
  expect(await billing.parseWebhook(delivery(subscription('subscription.past_due')))).toEqual({
    showId: 's1',
    change: { type: 'payment_failed', subscriptionId: 'sub_1' }
  });
  expect(await billing.parseWebhook(delivery(subscription('subscription.revoked')))).toEqual({
    showId: 's1',
    change: { type: 'ended', subscriptionId: 'sub_1' }
  });
});

test('a cancellation waits for the period to end; other events and other products are ignored', async () => {
  expect(await billing.parseWebhook(delivery(subscription('subscription.canceled')))).toBeNull();
  expect(await billing.parseWebhook(delivery({ type: 'order.paid', data: { id: 'ord_1', metadata: {} } }))).toBeNull();
  expect(await billing.parseWebhook(delivery(subscription('subscription.active', {})))).toBeNull();
  expect(await billing.parseWebhook(delivery({ type: 'some.future_event', data: {} }))).toBeNull();
});

test('a request not signed with our secret is refused', async () => {
  const forged = `whsec_${Buffer.from('someone else').toString('base64')}`;
  await expect(billing.parseWebhook(delivery(subscription('subscription.active'), forged))).rejects.toThrow();
});
