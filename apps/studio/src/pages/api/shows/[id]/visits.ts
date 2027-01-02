import type { APIRoute } from 'astro';

import { isPeriod } from '../../../../lib/visits';
import { ownedShow, problem } from '../../../../server/http';
import { visitsOf } from '../../../../server/visits';

export const prerender = false;

/** The show's visits over `?period=`; `visits` is null while nothing counts them. */
export const GET: APIRoute = async ({ params, locals, url }) => {
  const show = await ownedShow(locals, params.id);
  if (show instanceof Response) return show;
  const period = url.searchParams.get('period');
  if (!isPeriod(period)) return problem('Starpod can’t count visits over that time. Reload the page and try again.', 400);
  try {
    return Response.json({ visits: await visitsOf(show, period) });
  } catch (error) {
    console.error(`[visits] could not read ${show.projectId}:`, error);
    return problem('We couldn’t get your visitor counts. Try again in a moment.', 502);
  }
};
