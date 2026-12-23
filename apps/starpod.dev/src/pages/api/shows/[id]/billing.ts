import type { APIRoute } from 'astro';

import { ownedShow, problem } from '../../../../server/http';
import { platform } from '../../../../server/platform';

export const prerender = false;

/**
 * Sends the owner to Polar's portal for their card, receipts and
 * cancellation: only the subscription's own customer, since the portal
 * shows all of that customer's billing, not just this show's.
 */
export const GET: APIRoute = async ({ params, locals, url, redirect }) => {
  const show = await ownedShow(locals, params.id);
  if (show instanceof Response) return show;
  if (show.plan.state === 'trial') return problem('This show has no subscription yet.', 404);
  const portal = await platform.billing.portalUrl(
    show.plan.subscriptionId,
    locals.signedIn.user.email,
    `${url.origin}/app/${show.slug}#plan`
  );
  if (!portal) {
    return problem(
      'This show’s subscription was paid for with a different email address. To manage it, use the link in the emails Polar sent there.',
      403
    );
  }
  return redirect(portal, 303);
};
