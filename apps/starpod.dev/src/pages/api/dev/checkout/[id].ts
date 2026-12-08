import type { APIRoute } from 'astro';

import { handleBillingEvent } from '../../../../server/billing';
import { fakeControls } from '../../../../server/platform';

export const prerender = false;

/** The fake Stripe Checkout: pays at once and goes back to the app. */
export const GET: APIRoute = async ({ params, redirect }) => {
  const session = params.id && fakeControls.checkoutSession?.(params.id);
  if (!session) {
    return new Response('Not found', { status: 404 });
  }
  await handleBillingEvent(session.event);
  return redirect(session.successUrl, 303);
};
