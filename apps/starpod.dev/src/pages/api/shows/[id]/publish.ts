import type { APIRoute } from 'astro';

import { build, ownedShow } from '../../../../server/http';
import { canGoLive } from '../../../../server/plan';
import { platform } from '../../../../server/platform';

export const prerender = false;

/**
 * Publishes the draft. On a plan that cannot go live it answers with
 * Standard's checkout instead, which returns to the settings page to publish.
 */
export const POST: APIRoute = async ({ params, locals, url }) => {
  const show = await ownedShow(locals, params.id);
  if (show instanceof Response) return show;
  if (!canGoLive(show.plan)) {
    const page = `${url.origin}/app/${show.slug}`;
    const checkout = await platform.billing.checkoutSubscription({
      showId: show.id,
      email: locals.signedIn.user.email,
      successUrl: `${page}?subscribed=1`,
      cancelUrl: page
    });
    return Response.json({ checkout: checkout.url });
  }
  return build(locals, params.id, 'production');
};
