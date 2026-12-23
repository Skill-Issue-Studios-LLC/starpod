import type { APIRoute } from 'astro';

import { saveDraft } from '../../../../server/db/store';
import { noSuchShow, ownedShow, parseBody } from '../../../../server/http';
import { ShowSettingsSchema } from '../../../../server/model';

export const prerender = false;

/** Autosave: replaces the draft. */
export const PUT: APIRoute = async ({ params, request, locals }) => {
  const show = await ownedShow(locals, params.id);
  if (show instanceof Response) return show;
  const draft = await parseBody(request, ShowSettingsSchema);
  if (draft instanceof Response) return draft;
  // Only the draft, so a plan change billing saved meanwhile stays; and only
  // while the show is still this owner's, so it can't land after a claim.
  if (!(await saveDraft(show.id, show.ownerId, draft))) return noSuchShow();
  return new Response(null, { status: 204 });
};

// navigator.sendBeacon, as the page is left, can only POST.
export const POST = PUT;
