import type { APIRoute } from 'astro';

import { getDeployment, getShow } from '../../../../../server/db/store';
import { ownedShow, problem } from '../../../../../server/http';
import { refreshDeployment } from '../../../../../server/publish';

export const prerender = false;

/** How a build is doing; the publish bar polls this. */
export const GET: APIRoute = async ({ params, locals }) => {
  const show = await ownedShow(locals, params.id);
  if (show instanceof Response) return show;
  const stored = params.deploymentId ? await getDeployment(params.deploymentId) : undefined;
  if (stored?.showId !== show.id) return problem('No such build.', 404);
  const deployment = await refreshDeployment(stored.id);
  // A ready production build: say what is published now, which is its
  // settings unless a newer publish overtook it.
  if (deployment?.state === 'ready' && deployment.target === 'production') {
    return Response.json({ ...deployment, published: (await getShow(show.id))?.published ?? null });
  }
  return Response.json(deployment);
};
