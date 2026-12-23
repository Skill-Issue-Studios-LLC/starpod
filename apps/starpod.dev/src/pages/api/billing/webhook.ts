import { waitUntil } from '@vercel/functions';
import type { APIRoute } from 'astro';

import { handleBillingEvent, syncAfterBilling } from '../../../server/billing';
import { platform } from '../../../server/platform';
import { BadSignature } from '../../../server/platform/types';

export const prerender = false;

/**
 * Polar's subscription events. Polar waits 10 seconds for a 2xx, tries a
 * failed event 10 times, and turns the endpoint off after 10 events in a row
 * fail. So this answers once the plan is saved, and the site follows.
 */
export const POST: APIRoute = async ({ request }) => {
  let event;
  try {
    event = await platform.billing.parseWebhook(request);
    if (event) await handleBillingEvent(event);
  } catch (error) {
    if (error instanceof BadSignature) {
      console.warn(`[billing] refused a webhook: ${error.message}`);
      return new Response('Bad signature', { status: 400 });
    }
    console.error('[billing] could not handle a webhook; Polar sends it again', error);
    return new Response('Billing unavailable', { status: 503 });
  }
  if (event) waitUntil(syncAfterBilling(event.showId));
  return new Response(null, { status: 204 });
};
