import type { APIRoute } from 'astro';

import { publishedShows, saveFeedRead, showsToReconcile } from '../../../server/db/store';
import { finishDeletions } from '../../../server/delete-show';
import { reconcileDomains } from '../../../server/domains';
import { expireUnclaimedSites } from '../../../server/expire-unclaimed-sites';
import { checkFeed, readEpisodes } from '../../../server/feed';
import { watchFeeds } from '../../../server/feed-down';
import type { Show } from '../../../server/model';
import { canGoLive } from '../../../server/plan';
import { redeployIfStale, refreshBuildingDeployments, takeOffline } from '../../../server/publish';

export const prerender = false;

/** Feeds read at once: each may be 25 MB, in memory until it is parsed. Its episodes are a small part of that. */
const FEEDS_AT_ONCE = 4;
/** No feed is begun later than this into the pass, so that it ends, and answers, within the function's 300 seconds. */
const LAST_FEED_MS = 220_000;
/** Feeds a pass gets through even if each takes its whole 15 seconds, and what comes before them two minutes. */
const FEEDS_A_PASS = 24;

/**
 * Hourly (vercel.json): finishDeletions removes what is left of shows their
 * owners deleted, and expireUnclaimedSites removes sites nobody claimed in
 * two weeks. Both free addresses. Then it settles builds no tab
 * watched to the end, and takes offline each published show whose plan
 * ended. Then, side by side, it rebuilds each other published show whose
 * feed has a new episode or an edit, or whose site is still built for an old
 * address or was offline, and emails the owner of one whose feed has been
 * unreadable for a day (feed-down.ts), while reconcileDomains takes off each
 * project any domain Studio has no record of, puts back any recorded one that
 * is missing, and releases any never verified in a week.
 * Vercel sends CRON_SECRET as a bearer token. Without one set, only `astro
 * dev` answers: a deployed dashboard never lists its shows to anyone.
 */
export const GET: APIRoute = async ({ request }) => {
  const secret = process.env.CRON_SECRET;
  if (secret ? request.headers.get('authorization') !== `Bearer ${secret}` : !import.meta.env.DEV) {
    return new Response('Unauthorized', { status: 401 });
  }
  const begun = Date.now();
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
  const published = await publishedShows();
  const offline = await Promise.allSettled(
    published
      .filter((show) => !canGoLive(show.plan))
      .map(async (show) => {
        feeds.skip(show);
        return { slug: show.slug, offline: Boolean(await takeOffline(show.id)) };
      })
  );
  const toReconcile = await showsToReconcile();
  // Neither waits for the other: hosts that don't answer, or domains that
  // take long, can take the rest of the function's time.
  const reconciling = Promise.allSettled(
    toReconcile.map(async (show) => {
      // One whose first Publish was never recorded isn't among the published ones above.
      // A failed takedown is retried next hour, and doesn't hold up the domains.
      if (!canGoLive(show.plan) && !show.published) {
        await takeOffline(show.id).catch((error: unknown) => console.error(`Takedown of ${show.slug} failed`, error));
      }
      return { slug: show.slug, ...(await reconcileDomains(show)) };
    })
  );
  const inTurn = atMost(FEEDS_AT_ONCE);
  const rebuilt = await Promise.allSettled(
    startingElsewhere(published.filter((show) => canGoLive(show.plan))).map(async (show) => {
      const checked = await inTurn(async () =>
        Date.now() - begun < LAST_FEED_MS ? feeds.read(show, (url) => checkFeed(url, show.feed)) : null
      );
      if (!checked) return { slug: show.slug, waiting: true };
      const { read, episodes } = checked;
      // The version checked is the version built. Only a site rebuilt for
      // another reason than its feed needs a read of its own, ahead of the
      // feeds not looked at yet: it may be offline.
      const deployment = await redeployIfStale(
        show.id,
        read.fingerprint,
        async (from) => (episodes ? { episodes, fingerprint: read.fingerprint } : inTurn(() => readEpisodes(from, 0), true)),
        show
      );
      // After, since redeployIfStale compares it with the read before.
      if (read !== show.feed.read) await saveFeedRead(show.id, read, show.publication?.build);
      return { slug: show.slug, rebuilt: Boolean(deployment) };
    })
  );
  feeds.settle();
  const reconciled = await reconciling;
  for (const result of reconciled) {
    if (result.status === 'rejected') console.error('Domain check failed', result.reason);
  }
  const results = [...offline, ...rebuilt];
  const shows = results.map((result) =>
    result.status === 'fulfilled' ? result.value : { error: String(result.reason) }
  );
  for (const result of results) {
    if (result.status === 'rejected') console.error('Takedown or feed check failed', result.reason);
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

/**
 * The shows from another one on each hour, so feeds that use up a pass's time
 * don't keep the same ones waiting. More than a pass is sure to get through
 * start where the last one surely got to.
 */
function startingElsewhere(shows: Show[]): Show[] {
  const step = shows.length > FEEDS_A_PASS ? FEEDS_A_PASS : 1;
  const first = (Math.floor(Date.now() / 3_600_000) * step) % (shows.length || 1);
  return [...shows.slice(first), ...shows.slice(0, first)];
}

/** Runs each task given to it once fewer than `max` others are running: the `next` one, or in the order given. */
function atMost(max: number) {
  let running = 0;
  const waiting: Array<() => void> = [];
  return async <T>(task: () => Promise<T>, next = false): Promise<T> => {
    if (running < max) running++;
    else await new Promise<void>((start) => (next ? waiting.unshift(start) : waiting.push(start)));
    try {
      return await task();
    } finally {
      const start = waiting.shift();
      if (start) start();
      else running--;
    }
  };
}
