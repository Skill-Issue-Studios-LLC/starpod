import type { APIRoute } from 'astro';

import { publishedShows, showsWithProjects } from '../../../server/db/store';
import { reconcileDomains } from '../../../server/domains';
import { fetchFeed } from '../../../server/feed';
import { redeployIfStale, refreshBuildingDeployments } from '../../../server/publish';

export const prerender = false;

/**
 * Hourly (vercel.json): settles builds no tab watched to the end, then
 * rebuilds each published show whose published feed has a new episode or
 * whose site is still built for an old address, and takes off each project
 * any domain Studio has no record of (reconcileDomains). Vercel sends CRON_SECRET as a bearer token. Without one set, only
 * `astro dev` answers: a deployed dashboard never lists its shows to anyone.
 */
export const GET: APIRoute = async ({ request }) => {
  const secret = process.env.CRON_SECRET;
  if (secret ? request.headers.get('authorization') !== `Bearer ${secret}` : !import.meta.env.DEV) {
    return new Response('Unauthorized', { status: 401 });
  }
  await refreshBuildingDeployments();
  const results = await Promise.allSettled(
    (await publishedShows()).map(async (show) => {
      // The feed the site was published from, which Publish may have changed.
      const { fingerprint } = await fetchFeed(show.published?.rssFeed ?? show.feed.url);
      const deployment = await redeployIfStale(show.id, fingerprint);
      return { slug: show.slug, rebuilt: Boolean(deployment) };
    })
  );
  const shows = results.map((result) =>
    result.status === 'fulfilled' ? result.value : { error: String(result.reason) }
  );
  for (const result of results) {
    if (result.status === 'rejected') console.error('Feed check failed', result.reason);
  }
  const strays = await Promise.allSettled(
    (await showsWithProjects()).map(async (show) => ({ slug: show.slug, removed: await reconcileDomains(show) }))
  );
  for (const result of strays) {
    if (result.status === 'rejected') console.error('Domain check failed', result.reason);
  }
  return Response.json({
    shows,
    strays: strays.flatMap((result) =>
      result.status === 'fulfilled' && result.value.removed.length > 0 ? [result.value] : []
    )
  });
};
