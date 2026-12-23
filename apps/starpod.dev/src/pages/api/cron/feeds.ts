import type { APIRoute } from 'astro';

import { DELETES_PER_HOUR, deleteOldBuilds } from '../../../server/cleanup';
import { publishedShows, showsToReconcile } from '../../../server/db/store';
import { finishDeletions } from '../../../server/delete-show';
import { reconcileDomains } from '../../../server/domains';
import { fetchFeed } from '../../../server/feed';
import { canGoLive } from '../../../server/plan';
import { redeployIfStale, refreshBuildingDeployments, takeOffline } from '../../../server/publish';

export const prerender = false;

/**
 * Hourly (vercel.json): settles builds no tab watched to the end, takes
 * offline each published show whose plan ended, and rebuilds each other
 * one whose published feed has a new episode or whose site is still built
 * for an old address or was offline. Then reconcileDomains takes off each
 * project any domain Studio has no record of, puts back any recorded one
 * that is missing, and releases any never verified in a week, and
 * deleteOldBuilds deletes the builds nothing needs that are still there: a
 * deletion that failed, or an ended plan's site. Last, finishDeletions
 * removes what is left of shows their owners deleted. Vercel sends
 * CRON_SECRET as a bearer token. Without one set, only `astro dev`
 * answers: a deployed dashboard never lists its shows to anyone.
 */
export const GET: APIRoute = async ({ request }) => {
  const secret = process.env.CRON_SECRET;
  if (secret ? request.headers.get('authorization') !== `Bearer ${secret}` : !import.meta.env.DEV) {
    return new Response('Unauthorized', { status: 401 });
  }
  const budget = { left: DELETES_PER_HOUR };
  await refreshBuildingDeployments(budget);
  const results = await Promise.allSettled(
    (await publishedShows()).map(async (show) => {
      // An ended plan's site goes offline whatever its feed is doing.
      if (!canGoLive(show.plan)) return { slug: show.slug, offline: Boolean(await takeOffline(show.id)) };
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
  const hosted = await showsToReconcile();
  const reconciled = await Promise.allSettled(
    hosted.map(async (show) => {
      // One whose first Publish was never recorded isn't in the pass above.
      // A failed takedown is retried next hour, and doesn't hold up the domains.
      if (!canGoLive(show.plan) && !show.published) {
        await takeOffline(show.id).catch((error: unknown) => console.error(`Takedown of ${show.slug} failed`, error));
      }
      return { slug: show.slug, ...(await reconcileDomains(show)) };
    })
  );
  for (const result of reconciled) {
    if (result.status === 'rejected') console.error('Domain check failed', result.reason);
  }
  await Promise.all(hosted.map((show) => deleteOldBuilds(show.id, budget)));
  await finishDeletions();
  return Response.json({
    shows,
    domains: reconciled.flatMap((result) =>
      result.status === 'fulfilled' && result.value.removed.length + result.value.restored.length + result.value.released.length > 0
        ? [result.value]
        : []
    )
  });
};
