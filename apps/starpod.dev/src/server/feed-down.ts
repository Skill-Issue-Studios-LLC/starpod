// What the hourly pass does about a published feed it can't read: remembers
// since when, and tells the owner, whose site has stopped updating.
import { waitUntil } from '@vercel/functions';

import { clearFeedDown, countFeedDown, deploymentsOf, emailOf, getShow, saveFeedDownTold } from './db/store';
import { FeedError } from './feed';
import type { Show } from './model';
import { canGoLive } from './plan';
import { DASHBOARD_ORIGIN, platform } from './platform';

const DAY_MS = 24 * 60 * 60_000;
/**
 * How many hourly passes must fail before the owner hears: a day's, after the
 * first. Counted, not timed, so hours when the fault was ours are left out.
 * One that reads the feed starts them over.
 */
const TELL_AFTER_PASSES = 25;
/**
 * The least time since the last email about a show's feed before the first,
 * second and third about one outage: a feed down for good is mailed about on
 * days 1, 3 and 7, then never again. The first also waits for
 * TELL_AFTER_PASSES, and its week holds however often the feed comes and goes.
 */
const QUIET_MS = [7 * DAY_MS, 2 * DAY_MS, 4 * DAY_MS];
/** Fewer feeds than this failing at once is no sign that the fault is ours. */
const OUTAGE_FEEDS = 3;

type Failure = { show: Show; url: string; error: unknown };

/** The feed the site was published from, which Publish may have changed. */
const feedOf = (show: Show) => show.published?.rssFeed ?? show.feed.url;

/** Whether the owner has been told that this feed is down, and it has been since. */
const told = ({ show: { feed }, url }: Failure) => feed.down?.url === url && Boolean(feed.down.mails);

/** One pass's reads of the published feeds. */
export function watchFeeds() {
  const back: Show[] = [];
  const skipped: Show[] = [];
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
    /** The show's feed isn't read while its plan is over, so what was counted against it is out of date. */
    skip: (show: Show) => void skipped.push(show),
    /** Once every feed was tried. Beside the pass, which doesn't wait for Resend. */
    settle: () => waitUntil(settle(back, skipped, failures))
  };
}

/**
 * When most feeds fail in one pass, the fault is likely ours or the
 * network's, so that pass neither counts against a feed nor sends mail. Feeds
 * whose owners know are left out, or a few dead ones would look like an
 * outage forever. Never throws: what fails here is tried on the next pass.
 */
async function settle(back: Show[], skipped: Show[], failures: Failure[]): Promise<void> {
  const now = Date.now();
  const news = failures.filter((failure) => !told(failure));
  try {
    await Promise.all([...back, ...skipped].filter((show) => show.feed.down).map((show) => clearFeedDown(show.id)));
    if (news.length >= OUTAGE_FEEDS && news.length > back.length) {
      console.error(`[feed-down] ${news.length} feeds failed and ${back.length} were read, so no owner is told`);
      return;
    }
    await Promise.all(news.map(({ show, url }) => countFeedDown(show.id, url, now)));
  } catch (error) {
    console.error('[feed-down] could not note which feeds are down', error);
    return;
  }
  for (const failure of failures) await tellOwner(failure, now);
}

/**
 * Emails the owner if one of the outage's emails is due. The notice is named
 * after when the feed went down and which email it is, so one that went out but
 * could not be noted is dropped when it is sent again.
 */
async function tellOwner({ show: { id, slug }, url, error }: Failure, now: number): Promise<void> {
  try {
    // As it is now: the pass read the show before its feed.
    const show = await getShow(id);
    if (!show || !canGoLive(show.plan) || feedOf(show) !== url) return;
    const { down, downTold = -Infinity } = show.feed;
    if (!down || down.url !== url || down.passes < TELL_AFTER_PASSES) return;
    const { mails = 0 } = down;
    if (mails >= QUIET_MS.length || now - downTold < QUIET_MS[mails]) return;
    const mail = mails + 1;
    // Paid for again, but still the offline page: the email would say the site is online.
    const latest = (await deploymentsOf(id)).find((d) => d.target === 'production' && d.state !== 'error');
    if (latest?.offline) return;
    const email = await emailOf(show.ownerId);
    if (!email) return;
    await platform.mailer.sendFeedDown(email, {
      id: `${id}/${down.since}/${mail}`,
      stage: mail === 1 ? 'first' : mail < QUIET_MS.length ? 'again' : 'last',
      show: show.feed.title,
      feedUrl: url,
      ...(error instanceof FeedError && { found: error.found }),
      settingsUrl: `${DASHBOARD_ORIGIN}/app/${show.slug}`
    });
    await saveFeedDownTold(id, down.since, mail, now);
  } catch (error) {
    console.error(`[feed-down] could not tell the owner of ${slug} that its feed is down`, error);
  }
}
