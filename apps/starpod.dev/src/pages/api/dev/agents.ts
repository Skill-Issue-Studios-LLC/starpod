import type { APIRoute } from 'astro';

import { fakeControls } from '../../../server/platform';

export const prerender = false;

/**
 * Clears out the agent sites nobody claimed, by running the hourly expiry
 * pass as if the two weeks were up. The e2e suite calls it so its agent
 * creations are not refused by the caps a shared address shares.
 */
export const DELETE: APIRoute = async () => {
  const expire = fakeControls.expireAgentSites;
  if (!expire) return new Response('Not found', { status: 404 });
  return Response.json({ expired: await expire() });
};
