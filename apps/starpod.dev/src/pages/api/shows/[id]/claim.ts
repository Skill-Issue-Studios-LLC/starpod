import type { APIRoute } from 'astro';

import { claimUrl, newClaimToken } from '../../../../server/claim';
import { setClaimToken } from '../../../../server/db/store';
import { ownedShow, problem } from '../../../../server/http';

export const prerender = false;

/** Puts out a claim link for the show, replacing any earlier one. */
export const POST: APIRoute = async ({ params, locals, url }) => {
  const show = await ownedShow(locals, params.id);
  if (show instanceof Response) return show;
  if (show.plan.state !== 'trial') return problem('Only a show on a free preview can be handed over.', 409);
  const token = newClaimToken();
  await setClaimToken(show.id, token);
  return Response.json({ url: claimUrl(url.origin, token) });
};

/** Withdraws the show's claim link. */
export const DELETE: APIRoute = async ({ params, locals }) => {
  const show = await ownedShow(locals, params.id);
  if (show instanceof Response) return show;
  await setClaimToken(show.id, null);
  return new Response(null, { status: 204 });
};
