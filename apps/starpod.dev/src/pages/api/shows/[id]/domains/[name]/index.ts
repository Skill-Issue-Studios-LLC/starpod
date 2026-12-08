import type { APIRoute } from 'astro';

import { removeDomain } from '../../../../../../server/domains';
import { ownedShow, problem } from '../../../../../../server/owner';

export const prerender = false;

/** Disconnects a domain the customer owns, or drops a purchase that did not go through. */
export const DELETE: APIRoute = async ({ params, request }) => {
  const owned = await ownedShow(request, params.id);
  if (owned instanceof Response) return owned;
  const result = await removeDomain(owned.show, params.name ?? '');
  return result.ok
    ? new Response(null, { status: 204 })
    : problem(result.status, result.message);
};
