import type { APIRoute } from 'astro';
import * as v from 'valibot';

import { getShow } from '../../../../server/db/store';
import { deleteForOwner } from '../../../../server/delete-show';
import { noSuchShow, ownedShow, parseBody, problem } from '../../../../server/http';

export const prerender = false;

const Body = v.object({ confirm: v.string() });

/** Deletes the show for good. The owner confirms by typing its address (`slug`). */
export const DELETE: APIRoute = async ({ params, request, locals }) => {
  const show = await ownedShow(locals, params.id);
  if (show instanceof Response) return show;
  const body = await parseBody(request, Body);
  if (body instanceof Response) return body;
  if (body.confirm !== show.slug) return problem(`Type ${show.slug} to delete this show.`, 400);
  if (await deleteForOwner(show)) return new Response(null, { status: 204 });
  // Not deleted: it is someone else's or gone by now, or it still has a subscription.
  const now = await getShow(show.id);
  return now?.ownerId === show.ownerId
    ? problem('Cancel Standard before you delete this show: the billing portal is under Plan. Once it has ended, you can delete the show.', 409)
    : noSuchShow();
};
