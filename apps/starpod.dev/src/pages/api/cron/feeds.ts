import type { APIRoute } from 'astro';

import { publishedShows, showsToReconcile } from '../../../server/db/store';
import { finishDeletions } from '../../../server/delete-show';
import { reconcileDomains } from '../../../server/domains';
import { expireUnclaimedSites } from '../../../server/expire-unclaimed-sites';
import { fetchFeed } from '../../../server/feed';
import { watchFeeds } from '../../../server/feed-down';
import { canGoLive } from '../../../server/plan';
import { redeployIfStale, refreshBuildingDeployments, takeOffline } from '../../../server/publish';

export const prerender = false;

/**
 * Hourly (vercel.json): finishDeletions removes what is left of shows their
 * owners deleted, and expireUnclaimedSites removes sites nobody claimed in
 * two weeks. Both free addresses. Then it settles builds no tab watched to the end, takes
 * offline each published show whose plan ended, and rebuilds each other
 * one whose published feed has a new episode or whose site is still built
 * for an old address or was offline. It emails the owner of one whose feed
 * has been unreadable for a day (feed-down.ts). Then reconcileDomains takes off each
 * project any domain Studio has no record of, puts back any recorded one
 * that is missing, and releases any never verified in a week. Vercel sends
 * CRON_SECRET as a bearer token. Without one set, only `astro dev`
 * answers: a deployed dashboard never lists its shows to anyone.
 */
export const GET: APIRoute = async ({ request }) => {
  const secret = process.env.CRON_SECRET;
  if (secret ? request.headers.get('authorization') !== `Bearer ${secret}` : !import.meta.env.DEV) {
    return new Response('Unauthorized', { status: 401 });
  }
  // Before the feeds, which can take the rest of the function's time, and side
  // by side: each takes about a minute at most. One show or site that won't go
  // is logged, and the rest still get their turn.
  const [expired] = await Promise.all([
    expireUnclaimedSites().catch((error: unknown) => {
      console.error('Expiring unclaimed sites failed', error);
      return [];
    }),
    finishDeletions().catch((error: unknown) => console.error('Finishing deletions failed', error))
  ]);
  await refreshBuildingDeployments();
  const feeds = watchFeeds();
  const results = await Promise.allSettled(
    (await publishedShows()).map(async (show) => {
      // An ended plan's site goes offline whatever its feed is doing.
      if (!canGoLive(show.plan)) {
        feeds.skip(show);
        return { slug: show.slug, offline: Boolean(await takeOffline(show.id)) };
      }
      const { fingerprint } = await feeds.read(show, fetchFeed);
      const deployment = await redeployIfStale(show.id, fingerprint);
      return { slug: show.slug, rebuilt: Boolean(deployment) };
    })
  );
  feeds.settle();
  const shows = results.map((result) =>
    result.status === 'fulfilled' ? result.value : { error: String(result.reason) }
  );
  for (const result of results) {
    if (result.status === 'rejected') console.error('Feed check failed', result.reason);
  }
  const reconciled = await Promise.allSettled(
    (await showsToReconcile()).map(async (show) => {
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
  return Response.json({
    ...(expired.length > 0 && { expired }),
    shows,
    domains: reconciled.flatMap((result) =>
      result.status === 'fulfilled' && result.value.removed.length + result.value.restored.length + result.value.released.length > 0
        ? [result.value]
        : []
    )
  });
};
