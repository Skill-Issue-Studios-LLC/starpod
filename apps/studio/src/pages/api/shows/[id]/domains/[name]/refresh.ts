import type { APIRoute } from 'astro';

import { refreshDomain } from '../../../../../../server/domains';
import { ownedShow, problem } from '../../../../../../server/owner';

export const prerender = false;

/**
 * Checks DNS or the registration and applies what changed. Idempotent: every
 * open tab polls it, and a transition happens once.
 */
export const POST: APIRoute = async ({ params, request }) => {
  const owned = await ownedShow(request, params.id);
  if (owned instanceof Response) return owned;
  const view = await refreshDomain(owned.show, params.name ?? '');
  return view
    ? Response.json(view)
    : problem(404, 'Your show has no such domain.');
};
