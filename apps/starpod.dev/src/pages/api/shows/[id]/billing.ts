import type { APIRoute } from 'astro';

import { ownedShow, problem } from '../../../../server/http';
import { platform } from '../../../../server/platform';

export const prerender = false;

/** Sends the owner to Polar's portal for their card, receipts and cancellation. */
export const GET: APIRoute = async ({ params, locals, url, redirect }) => {
  const show = await ownedShow(locals, params.id);
  if (show instanceof Response) return show;
  if (show.plan.state === 'trial') return problem('This show has no subscription yet.', 404);
  return redirect(await platform.billing.portalUrl(show.plan.subscriptionId, `${url.origin}/app/${show.slug}#plan`), 303);
};
