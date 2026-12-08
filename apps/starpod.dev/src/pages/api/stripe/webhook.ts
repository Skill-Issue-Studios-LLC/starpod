import type { APIRoute } from 'astro';

import { handleBillingEvent } from '../../../server/billing';
import { platform } from '../../../server/platform';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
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
