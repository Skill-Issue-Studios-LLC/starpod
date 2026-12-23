import type { APIRoute } from 'astro';

import { handleBillingEvent } from '../../../server/billing';
import { platform } from '../../../server/platform';
import { loaded } from '../../../server/platform/on-first-call';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  try {
    await loaded(platform.billing);
  } catch (error) {
    // Polar didn't load: a 5xx so Polar delivers the event again, not a 400 that drops it.
    console.error('[billing] could not load Polar', error);
    return new Response('Billing unavailable', { status: 503 });
  }
  let event;
  try {
    event = await platform.billing.parseWebhook(request);
  } catch {
    return new Response('Bad signature', { status: 400 });
  }
  if (event) {
    await handleBillingEvent(event);
  }
  return new Response(null, { status: 204 });
};
