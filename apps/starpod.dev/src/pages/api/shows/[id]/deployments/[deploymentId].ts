import type { APIRoute } from 'astro';

import { deploymentsOf, getDeployment, getShow } from '../../../../../server/db/store';
import { ownedShow, problem } from '../../../../../server/http';
import { refreshDeployment, unrecorded } from '../../../../../server/publish';

export const prerender = false;

/** How a build is doing; the publish bar polls this. */
export const GET: APIRoute = async ({ params, locals }) => {
  const show = await ownedShow(locals, params.id);
  if (show instanceof Response) return show;
  const id = params.deploymentId ?? '';
  const stored = await getDeployment(id);
  // A build first seen before the host had taken it goes by the host's ID
  // since: it is the show's latest.
  const followed =
    stored?.showId === show.id ? id : !stored && unrecorded(id) ? (await deploymentsOf(show.id))[0]?.id : undefined;
  if (!followed) return problem('No such build.', 404);
  const deployment = await refreshDeployment(followed);
  // A ready production build: say what is published now, which is its
  // settings unless a newer publish overtook it.
  if (deployment?.state === 'ready' && deployment.target === 'production') {
    return Response.json({ ...deployment, published: (await getShow(show.id))?.published ?? null });
  }
  return Response.json(deployment);
};
