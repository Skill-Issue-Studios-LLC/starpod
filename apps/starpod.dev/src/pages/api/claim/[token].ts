import type { APIRoute } from 'astro';

import { getShowByClaimToken } from '../../../server/db/store';
import { handOver } from '../../../server/domains';

export const prerender = false;

/**
 * Makes the signed-in user the owner of the show the link names, and spends
 * the link. A link that was used, withdrawn, or names a show that has since
 * subscribed goes back to the claim page, which then says so.
 */
export const POST: APIRoute = async ({ params, locals, redirect }) => {
  const token = params.token ?? '';
  const userId = locals.signedIn.user.id;
  const show = await getShowByClaimToken(token);
  if (show?.ownerId === userId) return redirect(`/app/${show.slug}`, 303);
  const claimed = show && (await handOver(show.id, token, userId));
  return claimed ? redirect(`/app/${claimed.slug}`, 303) : redirect(`/claim/${encodeURIComponent(token)}`, 303);
};
