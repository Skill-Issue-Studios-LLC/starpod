import type { APIRoute } from 'astro';

import { saveShow } from '../../../../server/db/store';
import { ownedShow, parseBody } from '../../../../server/http';
import { ShowSettingsSchema } from '../../../../server/model';

export const prerender = false;

/** Autosave: replaces the draft. */
export const PUT: APIRoute = async ({ params, request, locals }) => {
  const show = await ownedShow(locals, params.id);
  if (show instanceof Response) return show;
  const draft = await parseBody(request, ShowSettingsSchema);
  if (draft instanceof Response) return draft;
  await saveShow({ ...show, draft });
  return new Response(null, { status: 204 });
};

// navigator.sendBeacon, as the page is left, can only POST.
export const POST = PUT;
