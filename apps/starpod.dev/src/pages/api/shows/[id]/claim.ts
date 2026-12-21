import type { APIRoute } from 'astro';

import { claimUrl, newClaimToken } from '../../../../server/claim';
import { getShow, setClaimToken } from '../../../../server/db/store';
import { noSuchShow, ownedShow, problem } from '../../../../server/http';

export const prerender = false;

const notTrial = () => problem('Only a show on a free preview can be handed over.', 409);

/** Puts out a claim link for the show, replacing any earlier one. */
export const POST: APIRoute = async ({ params, locals, url }) => {
  const show = await ownedShow(locals, params.id);
  if (show instanceof Response) return show;
  if (show.plan.state !== 'trial') return notTrial();
  const token = newClaimToken();
  if (!(await setClaimToken(show.id, show.ownerId, token))) {
    // Claimed or subscribed while the request was on its way: say which.
    const now = await getShow(show.id);
    return now?.ownerId === show.ownerId ? notTrial() : noSuchShow();
  }
  return Response.json({ url: claimUrl(url.origin, token) });
};

/** Withdraws the show's claim link. */
export const DELETE: APIRoute = async ({ params, locals }) => {
  const show = await ownedShow(locals, params.id);
  if (show instanceof Response) return show;
  if (!(await setClaimToken(show.id, show.ownerId, null))) return noSuchShow();
  return new Response(null, { status: 204 });
};
