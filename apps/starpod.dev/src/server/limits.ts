// Every cap on what trial accounts may build, so bots can't run up the
// hosting bill. Routes ask here before a preview build or a new show; the
// numbers live nowhere else. Counts read the show and deployment rows, and a
// count and the build after it are not one step, so requests at once can
// overshoot a limit by a few.
import { countPreviews, countShows, previewBuildingSince } from './db/store';
import type { Plan, Show } from './model';
import { canGoLive } from './plan';

/** Shows on a trial one account may hold. */
export const TRIAL_SHOWS_PER_ACCOUNT = 2;
/** Preview builds of one unpaid show a day. */
export const PREVIEWS_PER_SHOW_PER_DAY = 20;
/** Preview builds an hour across one account's unpaid shows: what stops a bad actor first. */
export const TRIAL_PREVIEWS_PER_ACCOUNT_PER_HOUR = 10;
/** Preview builds an hour across every unpaid show: the circuit breaker. */
export const TRIAL_PREVIEWS_PER_HOUR = 200;
/** A preview still building after this long is stuck, and no longer holds the show's next one. */
export const PREVIEW_STALE_MS = 10 * 60_000;

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;

/** The plan states whose shows can't go live (see canGoLive), so their previews are counted. */
const UNPAID: Plan['state'][] = ['trial', 'canceled'];

export type Verdict = { ok: true } | { ok: false; message: string; retryAfterSeconds: number };

/** Who is asking: the signed-in user. */
export type Account = { id: string; email: string };

/** Staff, from STAFF_EMAILS (comma separated, any case), are never limited. */
const STAFF = new Set(
  (process.env.STAFF_EMAILS ?? '')
    .split(',')
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean)
);

export const isStaff = (account: Account) => STAFF.has(account.email.toLowerCase());

const OK: Verdict = { ok: true };

/** Seconds until a window's count drops, from when its oldest build started. */
const secondsUntil = (oldest: Date | null, windowMs: number, now: number) =>
  Math.max(1, Math.ceil(((oldest?.getTime() ?? now) + windowMs - now) / 1000));

/** In words, for a message: "in about 12 minutes". */
function inAbout(seconds: number): string {
  if (seconds < 90) return 'in a minute';
  const minutes = Math.round(seconds / 60);
  if (minutes < 90) return `in about ${minutes} minutes`;
  return `in about ${Math.round(minutes / 60)} hours`;
}

/** Whether `account` may start another show on a trial. */
export async function canCreateShow(account: Account): Promise<Verdict> {
  if (isStaff(account)) return OK;
  const trials = await countShows({ ownerId: account.id, planStates: ['trial'] });
  if (trials < TRIAL_SHOWS_PER_ACCOUNT) return OK;
  // Nothing frees up with time: a show subscribes or stays.
  return {
    ok: false,
    message: `You can have ${TRIAL_SHOWS_PER_ACCOUNT} trial shows. Subscribe one to add another.`,
    retryAfterSeconds: 0
  };
}

/**
 * Whether `account` may build a preview of `show`. One at a time for every
 * show; the counts only for shows that can't go live, narrowest first, so
 * one account's flood meets its own limit before the site-wide one.
 */
export async function canPreview(account: Account, show: Show, now = Date.now()): Promise<Verdict> {
  if (isStaff(account)) return OK;

  const building = await previewBuildingSince(show.id, new Date(now - PREVIEW_STALE_MS));
  if (building) {
    return {
      ok: false,
      message: 'Your last preview is still building. Try again once it’s done, in a minute or so.',
      retryAfterSeconds: 30
    };
  }
  if (canGoLive(show.plan)) return OK;

  const day = await countPreviews({ showId: show.id, since: new Date(now - DAY_MS) });
  if (day.count >= PREVIEWS_PER_SHOW_PER_DAY) {
    const wait = secondsUntil(day.oldest, DAY_MS, now);
    return {
      ok: false,
      message: `This show has had ${PREVIEWS_PER_SHOW_PER_DAY} previews today. Try again ${inAbout(wait)}, or subscribe for unlimited previews.`,
      retryAfterSeconds: wait
    };
  }

  const hour = new Date(now - HOUR_MS);
  const mine = await countPreviews({ ownerId: show.ownerId, planStates: UNPAID, since: hour });
  if (mine.count >= TRIAL_PREVIEWS_PER_ACCOUNT_PER_HOUR) {
    const wait = secondsUntil(mine.oldest, HOUR_MS, now);
    return {
      ok: false,
      message: `You’ve built ${TRIAL_PREVIEWS_PER_ACCOUNT_PER_HOUR} previews in the last hour. Try again ${inAbout(wait)}.`,
      retryAfterSeconds: wait
    };
  }

  const site = await countPreviews({ planStates: UNPAID, since: hour });
  if (site.count >= TRIAL_PREVIEWS_PER_HOUR) {
    return {
      ok: false,
      message: 'Lots of sites are building right now. Try again in a few minutes.',
      retryAfterSeconds: 5 * 60
    };
  }
  return OK;
}
