import { createHmac } from 'node:crypto';

export const secret = `whsec_${Buffer.from('a test signing key').toString('base64')}`;

/**
 * A webhook as Polar sends it, signed the way Polar signs them (Standard
 * Webhooks: HMAC-SHA256 of "<id>.<timestamp>.<body>" with the secret's
 * base64 key).
 */
export function delivery(payload: object, signingSecret = secret) {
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
