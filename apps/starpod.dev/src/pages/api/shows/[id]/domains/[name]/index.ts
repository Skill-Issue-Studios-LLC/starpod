import type { APIRoute } from 'astro';

import { removeDomain } from '../../../../../../server/domains';
import { ownedShow, problem } from '../../../../../../server/owner';

export const prerender = false;

/** Disconnects a domain the customer owns. */
export const DELETE: APIRoute = async ({ params, request }) => {
  const owned = await ownedShow(request, params.id);
  if (owned instanceof Response) return owned;
  const since = new URL(request.url).searchParams.get('since') ?? undefined;
  const result = await removeDomain(owned.show, params.name ?? '', since);
  return result.ok
    ? new Response(null, { status: 204 })
    : problem(result.status, result.message);
};
