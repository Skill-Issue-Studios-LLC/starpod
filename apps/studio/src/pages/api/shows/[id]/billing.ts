import type { APIRoute } from 'astro';

import { PAID_BY_ANOTHER_EMAIL } from '../../../../lib/product';
import { ownedShow, problem } from '../../../../server/http';
import { platform } from '../../../../server/platform';

export const prerender = false;

/**
 * Sends the owner to Polar's portal for their card, receipts and
 * cancellation: only the subscription's own customer, since the portal
 * shows all of that customer's billing, not just this show's. Anyone else is
 * told so in the settings, since the browser opens this as a page.
 */
export const GET: APIRoute = async ({ params, request, locals, url, redirect }) => {
  const show = await ownedShow(locals, params.id);
  if (show instanceof Response) return show;
  if (show.plan.state === 'trial') return problem('This show has no subscription yet.', 404);
  const portal = await platform.billing.portalUrl(
    show.plan.subscriptionId,
    locals.signedIn.user.email,
    `${url.origin}/app/${show.slug}#plan`
  );
  if (!portal) {
    return request.headers.get('sec-fetch-mode') === 'navigate'
      ? redirect(`/app/${show.slug}?billing=refused#plan`, 303)
      : problem(PAID_BY_ANOTHER_EMAIL, 403);
  }
  return redirect(portal, 303);
};
