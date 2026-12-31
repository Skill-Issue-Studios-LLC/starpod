import type { APIRoute } from 'astro';

import { handleBillingEvent, syncAfterBilling } from '../../../../server/billing';
import { fakeControls } from '../../../../server/platform';

export const prerender = false;

/** The fake checkout: pays at once and goes back to the app. */
export const GET: APIRoute = async ({ params, redirect }) => {
  const session = params.id && (await fakeControls.payCheckout?.(params.id));
  if (!session) {
    return new Response('Not found', { status: 404 });
  }
  await handleBillingEvent(session.event);
  await syncAfterBilling(session.event.showId);
  return redirect(session.successUrl, 303);
};
