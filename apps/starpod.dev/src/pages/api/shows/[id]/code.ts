import type { APIRoute } from 'astro';

import { getShow, setCode } from '../../../../server/db/store';
import { accountOf, noSuchShow, parseBody, problem } from '../../../../server/http';
import { isStaff } from '../../../../server/limits';
import { SiteCodeSchema, type Show } from '../../../../server/model';
import { platform } from '../../../../server/platform';
import { CodeUnavailable } from '../../../../server/platform/types';

export const prerender = false;

/**
 * The show, for staff only: the code runs in Studio's own Vercel team. Anyone's
 * show, because a claim leaves its code in place and the new owner can't
 * change it, so staff have to be able to when its repo or branch goes away.
 */
async function staffShow(locals: App.Locals, id: string | undefined): Promise<Show | Response> {
  if (!isStaff(accountOf(locals))) return problem('Only Starpod’s staff can connect a repo.', 403);
  return (id && (await getShow(id))) || noSuchShow();
}

/** Lays the branch's `src/` and `public/` over the show's site from its next build on. */
export const PUT: APIRoute = async ({ params, request, locals }) => {
  const show = await staffShow(locals, params.id);
  if (show instanceof Response) return show;
  const code = await parseBody(request, SiteCodeSchema);
  if (code instanceof Response) return code;
  try {
    const sha = await platform.code.headOf(code);
    if (!(await setCode(show.id, show.ownerId, code))) return noSuchShow();
    return Response.json({ code, sha });
  } catch (error) {
    if (error instanceof CodeUnavailable) return problem(error.message, 422);
    throw error;
  }
};

/** Goes back to the site Studio makes by itself. */
export const DELETE: APIRoute = async ({ params, locals }) => {
  const show = await staffShow(locals, params.id);
  if (show instanceof Response) return show;
  if (!(await setCode(show.id, show.ownerId, null))) return noSuchShow();
  return new Response(null, { status: 204 });
};
