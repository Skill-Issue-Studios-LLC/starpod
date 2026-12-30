// What the hourly pass does about a published feed it can't read: remembers
// since when, and tells the owner, whose site has stopped updating.
import { waitUntil } from '@vercel/functions';

import { clearFeedDown, deploymentsOf, emailOf, getShow, saveFeedDown, saveFeedDownTold } from './db/store';
import { FeedError } from './feed';
import type { Show } from './model';
import { canGoLive } from './plan';
import { DASHBOARD_ORIGIN, platform } from './platform';

const DAY_MS = 24 * 60 * 60_000;
/** How long every pass must fail before the owner hears. One that reads the feed starts it over. */
const TELL_AFTER_MS = DAY_MS;
/** The least time between two emails about a show's feed, however often it comes and goes. */
const QUIET_MS = 7 * DAY_MS;
/** Fewer feeds than this failing at once is no sign that the fault is ours. */
const OUTAGE_FEEDS = 3;

type Failure = { show: Show; url: string; error: unknown };

/** The feed the site was published from, which Publish may have changed. */
const feedOf = (show: Show) => show.published?.rssFeed ?? show.feed.url;

/** Whether the owner has been told that this feed is down, and it has been since. */
const told = ({ show: { feed }, url }: Failure) =>
  feed.down?.url === url && feed.downTold !== undefined && feed.downTold >= feed.down.since;

/** One pass's reads of the published feeds. */
export function watchFeeds() {
  const back: Show[] = [];
  const failures: Failure[] = [];
  return {
    /** Reads the show's published feed with `fetch`, and remembers how that went. */
    async read<T>(show: Show, fetch: (url: string) => Promise<T>): Promise<T> {
      const url = feedOf(show);
      try {
        const feed = await fetch(url);
        back.push(show);
        return feed;
      } catch (error) {
        failures.push({ show, url, error });
        throw error;
      }
    },
    /** Once every feed was tried. Beside the pass, which doesn't wait for Resend. */
    settle: () => waitUntil(settle(back, failures))
  };
}

/**
 * When most feeds fail in one pass, the fault is likely ours or the
 * network's, so that pass neither counts against a feed nor sends mail. Feeds
 * whose owners know are left out, or a few dead ones would look like an
 * outage forever. Never throws: what fails here is tried on the next pass.
 */
async function settle(back: Show[], failures: Failure[]): Promise<void> {
  const now = Date.now();
  const news = failures.filter((failure) => !told(failure));
  try {
    await Promise.all(back.filter((show) => show.feed.down).map((show) => clearFeedDown(show.id)));
    if (news.length >= OUTAGE_FEEDS && news.length > back.length) {
      console.error(`[feed-down] ${news.length} feeds failed and ${back.length} were read, so no owner is told`);
      return;
    }
    await Promise.all(news.map(({ show, url }) => saveFeedDown(show.id, { url, since: now })));
  } catch (error) {
    console.error('[feed-down] could not note which feeds are down', error);
    return;
  }
  for (const failure of news) await tellOwner(failure, now);
}

/**
 * Emails the owner once the feed has been down for a day. The notice is named
 * after when the feed went down, so one that went out but could not be noted
 * is dropped when it is sent again.
 */
async function tellOwner({ show: { id, slug }, url, error }: Failure, now: number): Promise<void> {
  try {
    // As it is now: the pass read the show before its feed.
    const show = await getShow(id);
    if (!show || !canGoLive(show.plan) || feedOf(show) !== url) return;
    const { down, downTold = -Infinity } = show.feed;
    if (!down || now - down.since < TELL_AFTER_MS || now - downTold < QUIET_MS) return;
    // Paid for again, but still the offline page: the email would say the site is online.
    const latest = (await deploymentsOf(id)).find((d) => d.target === 'production' && d.state !== 'error');
    if (latest?.offline) return;
    const email = await emailOf(show.ownerId);
    if (!email) return;
    await platform.mailer.sendFeedDown(email, {
      id: `${id}/${down.since}`,
      show: show.feed.title,
      feedUrl: url,
      ...(error instanceof FeedError && { found: error.found }),
      settingsUrl: `${DASHBOARD_ORIGIN}/app/${show.slug}`
    });
    await saveFeedDownTold(id, now);
  } catch (error) {
    console.error(`[feed-down] could not tell the owner of ${slug} that its feed is down`, error);
  }
}
