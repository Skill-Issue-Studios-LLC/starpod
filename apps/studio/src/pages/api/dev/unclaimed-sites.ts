import type { APIRoute } from 'astro';

import { fakeControls } from '../../../server/platform';

export const prerender = false;

/**
 * Clears out the sites nobody claimed, by running the hourly expiry pass as
 * if the two weeks were up. The e2e suite calls it so its creations are not
 * refused by caps that every test on this address shares.
 */
export const DELETE: APIRoute = async () => {
  const expire = fakeControls.expireUnclaimedSites;
  if (!expire) return new Response('Not found', { status: 404 });
  return Response.json({ expired: await expire() });
};
