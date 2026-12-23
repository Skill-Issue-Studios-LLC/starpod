import type { APIRoute } from 'astro';

import { DELETES_PER_HOUR, deleteOldBuilds } from '../../../server/cleanup';
import { publishedShows, saveFeedRead, showsToReconcile } from '../../../server/db/store';
import { finishDeletions } from '../../../server/delete-show';
import { reconcileDomains } from '../../../server/domains';
import { checkFeed } from '../../../server/feed';
import { canGoLive } from '../../../server/plan';
import { redeployIfStale, refreshBuildingDeployments, takeOffline } from '../../../server/publish';

export const prerender = false;

/** Feeds read at once: each may be 25 MB, in memory until it is parsed. */
const FEEDS_AT_ONCE = 4;

/**
 * Hourly (vercel.json): settles builds no tab watched to the end, takes
 * offline each published show whose plan ended, and rebuilds each other
 * one whose published feed has a new episode or an edit, or whose site is
 * still built for an old address or was offline. Then reconcileDomains
 * takes off each project any domain Studio has no record of, puts back any
 * recorded one that is missing, and releases any never verified in a week,
 * and deleteOldBuilds deletes the builds nothing needs that are still
 * there: a deletion that failed, or an ended plan's site. Last,
 * finishDeletions removes what is left of shows their owners deleted.
 * Vercel sends CRON_SECRET as a bearer token. Without one set, only `astro
 * dev` answers: a deployed dashboard never lists its shows to anyone.
 */
export const GET: APIRoute = async ({ request }) => {
  const secret = process.env.CRON_SECRET;
  if (secret ? request.headers.get('authorization') !== `Bearer ${secret}` : !import.meta.env.DEV) {
    return new Response('Unauthorized', { status: 401 });
  }
  const budget = { left: DELETES_PER_HOUR };
  await refreshBuildingDeployments(budget);
  const inTurn = atMost(FEEDS_AT_ONCE);
  const results = await Promise.allSettled(
    (await publishedShows()).map(async (show) => {
      // An ended plan's site goes offline whatever its feed is doing.
      if (!canGoLive(show.plan)) return { slug: show.slug, offline: Boolean(await takeOffline(show.id)) };
      return inTurn(async () => {
        // The feed the site was published from, which Publish may have changed.
        const read = await checkFeed(show.published?.rssFeed ?? show.feed.url, show.feed);
        const deployment = await redeployIfStale(show.id, read.fingerprint);
        // After, since redeployIfStale compares it with the read before.
        if (read !== show.feed.read) await saveFeedRead(show.id, read);
        return { slug: show.slug, rebuilt: Boolean(deployment) };
      });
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

/** Runs each task given to it once fewer than `max` others are running. */
function atMost(max: number) {
  let running = 0;
  const waiting: Array<() => void> = [];
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (running < max) running++;
    else await new Promise<void>((start) => waiting.push(start));
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running--;
    }
  };
}
