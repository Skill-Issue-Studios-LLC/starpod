// Every cap on what trial accounts may build, so bots can't run up the
// hosting bill. Routes ask here before a preview build or a new show; the
// numbers live nowhere else. A show and a preview are each recorded by a
// write that checks the counts itself, before anything is built, so requests
// at once can't all pass. What an account made and built stays its own when
// a claim moves the show, so two accounts can't pass shows back and forth to
// start over, and whoever claims one starts with nothing counted.
import { countPreviews, countTrialShows, createShowWithin, deletionsOf, getShow, previewBuildingSince, reservePreview, saveShow } from './db/store';
import type { Show } from './model';
import { canGoLive } from './plan';
import { pendingId, refreshDeployment } from './publish';

/** Shows one account may create that are still on a trial. */
export const TRIAL_SHOWS_PER_ACCOUNT = 2;
/**
 * Shows one account created that are deleted but still have a row. Deleting a trial makes room for another at once,
 * while the row costs every hourly pass work until it goes.
 */
export const DELETED_SHOWS_PER_ACCOUNT = 10;
/** Preview builds of one unpaid show a day, by one account. */
export const PREVIEWS_PER_SHOW_PER_DAY = 20;
/** Preview builds of unpaid shows one account may start an hour: what stops a bad actor first. */
export const TRIAL_PREVIEWS_PER_ACCOUNT_PER_HOUR = 10;
/** Preview builds an hour across every unpaid show: the circuit breaker. */
export const TRIAL_PREVIEWS_PER_HOUR = 200;
/** A preview still building after this long is stuck, and no longer holds the show's next one. */
export const PREVIEW_STALE_MS = 10 * 60_000;

/** Photos and logos one show may upload: each stays until the show is deleted. */
export const IMAGES_PER_SHOW = 500;

const HOUR_MS = 60 * 60_000;
const DAY_MS = 24 * HOUR_MS;
/** The longest window previews are counted over. */
const COUNTED_MS = DAY_MS;
/**
 * How long a Polar checkout can be paid for. Nothing closes one early. A
 * payment made in time can go through later still: that one is the webhook's.
 */
const CHECKOUT_MS = 24 * HOUR_MS;
/**
 * How long a deleted show's row stays, so that the hourly pass can remove
 * what arrives late: an upload that was under way, or the subscription of a
 * checkout that was open. No limit counts its previews by then either. The
 * hour is for requests that began just before the show was deleted.
 */
export const DELETED_KEPT_MS = Math.max(COUNTED_MS, CHECKOUT_MS) + HOUR_MS;

export type Refusal = { ok: false; message: string; retryAfterSeconds: number };
export type Verdict = { ok: true } | Refusal;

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

const TOO_MANY_SHOWS: Refusal = {
  ok: false,
  message: `You can have ${TRIAL_SHOWS_PER_ACCOUNT} trial shows. Subscribe one to add another.`,
  // Nothing frees up with time: a show subscribes, is deleted or stays.
  retryAfterSeconds: 0
};

/**
 * Whether `account` may create another show: asked before its feed is read.
 * Its deleted shows first, since subscribing would not help with those.
 */
export async function canCreateShow(account: Account, now = Date.now()): Promise<Verdict> {
  if (isStaff(account)) return OK;
  const deletions = await deletionsOf(account.id);
  const over = deletions.length - DELETED_SHOWS_PER_ACCOUNT;
  if (over >= 0) {
    // The hourly pass removes a row once its time is up. One still there an hour later is stuck, and may stay.
    const waits = deletions.map((at) => at.getTime() + DELETED_KEPT_MS + HOUR_MS - now).filter((ms) => ms > 0);
    const wait = Math.ceil((waits[over] ?? HOUR_MS) / 1000);
    return {
      ok: false,
      message: `${deletions.length} shows you made are still being deleted. Try again ${inAbout(wait)}.`,
      retryAfterSeconds: wait
    };
  }
  return (await countTrialShows(account.id)) < TRIAL_SHOWS_PER_ACCOUNT ? OK : TOO_MANY_SHOWS;
}

/** Records the account's new show, unless it has its limit by now. */
export async function addShow(account: Account, show: Show): Promise<Verdict> {
  if (isStaff(account)) {
    await saveShow(show);
    return OK;
  }
  if (await createShowWithin(show, { trials: TRIAL_SHOWS_PER_ACCOUNT, deleted: DELETED_SHOWS_PER_ACCOUNT })) return OK;
  const verdict = await canCreateShow(account);
  return verdict.ok ? { ok: false, message: 'Your shows just changed. Try again.', retryAfterSeconds: 0 } : verdict;
}

/** Whether the show's plan lifts the counts: as it is now, since a subscription can start while the host is asked. */
const paid = async (show: Show) => canGoLive(((await getShow(show.id)) ?? show).plan);

const since = (now: number) => ({ day: new Date(now - DAY_MS), hour: new Date(now - HOUR_MS) });

/**
 * Whether `account` may build a preview of `show`, and why not. One at a
 * time for every show; the counts only for shows that can't go live,
 * narrowest first, so one account's flood meets its own limit before the
 * site-wide one. startPreview has the last word.
 */
export async function canPreview(account: Account, show: Show, now = Date.now()): Promise<Verdict> {
  if (isStaff(account)) return OK;

  if (await stillBuilding(show.id, now)) {
    return {
      ok: false,
      message: 'Your last preview is still building. Try again once it’s done, in a minute or so.',
      retryAfterSeconds: 30
    };
  }
  if (await paid(show)) return OK;

  const { day, hour } = since(now);
  const today = await countPreviews({ countedFor: account.id, showId: show.id, since: day });
  if (today.count >= PREVIEWS_PER_SHOW_PER_DAY) {
    const wait = secondsUntil(today.oldest, DAY_MS, now);
    return {
      ok: false,
      message: `This show has had ${PREVIEWS_PER_SHOW_PER_DAY} previews today. Try again ${inAbout(wait)}, or subscribe for unlimited previews.`,
      retryAfterSeconds: wait
    };
  }

  const mine = await countPreviews({ countedFor: account.id, since: hour });
  if (mine.count >= TRIAL_PREVIEWS_PER_ACCOUNT_PER_HOUR) {
    const wait = secondsUntil(mine.oldest, HOUR_MS, now);
    return {
      ok: false,
      message: `You’ve built ${TRIAL_PREVIEWS_PER_ACCOUNT_PER_HOUR} previews in the last hour. Try again ${inAbout(wait)}.`,
      retryAfterSeconds: wait
    };
  }

  const site = await countPreviews({ since: hour });
  return site.count >= TRIAL_PREVIEWS_PER_HOUR ? BUSY : OK;
}

const BUSY: Refusal = {
  ok: false,
  message: 'Lots of sites are building right now. Try again in a few minutes.',
  retryAfterSeconds: 5 * 60
};

/** Whether the show's last preview is under way: the host is asked, since nobody may have watched it finish. */
async function stillBuilding(showId: string, now: number): Promise<boolean> {
  const id = await previewBuildingSince(showId, new Date(now - PREVIEW_STALE_MS));
  if (!id) return false;
  try {
    return (await refreshDeployment(id))?.state === 'building';
  } catch (error) {
    console.error(`[limits] could not check on preview ${id}`, error);
    return true;
  }
}

/**
 * Reserves a preview build of `show` for `account`: the row deployPreview
 * builds under, or why not.
 */
export async function startPreview(
  account: Account,
  show: Show,
  now = Date.now()
): Promise<{ ok: true; reserved: string } | Refusal> {
  const verdict = await canPreview(account, show, now);
  if (!verdict.ok) return verdict;
  const reserved = pendingId(crypto.randomUUID());
  const staff = isStaff(account);
  const limited = !staff && !(await paid(show));
  const { day, hour } = since(now);
  const made = await reservePreview(
    { id: reserved, showId: show.id, ownerId: show.ownerId, countedFor: limited ? account.id : null, at: new Date(now) },
    {
      alone: staff ? undefined : new Date(now - PREVIEW_STALE_MS),
      caps: limited
        ? [
            { countedFor: account.id, showId: show.id, since: day, max: PREVIEWS_PER_SHOW_PER_DAY },
            { countedFor: account.id, since: hour, max: TRIAL_PREVIEWS_PER_ACCOUNT_PER_HOUR },
            { since: hour, max: TRIAL_PREVIEWS_PER_HOUR }
          ]
        : []
    }
  );
  if (made) return { ok: true, reserved };
  // Another request got there first, or the show was claimed.
  const after = await canPreview(account, show, now);
  return after.ok ? { ok: false, message: 'Your show just changed. Reload and try again.', retryAfterSeconds: 0 } : after;
}
