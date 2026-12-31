// Every cap on what accounts may build, so bots can't run up the
// hosting bill. Routes ask here before a preview build or a new show; the
// numbers live nowhere else. A show and a preview are each recorded by a
// write that checks the counts itself, before anything is built, so requests
// at once can't all pass. What an account made and built stays its own when
// a claim moves the show, so two accounts can't pass shows back and forth to
// start over, and whoever claims one starts with nothing counted. Nobody
// signs in for a site made without an account (today an agent's, agents.ts),
// nor to preview a show on the public page (peek.ts), so those have caps of
// their own, counted per client address and across every such caller, and
// kept apart from what signed-in people may build and from each other.
import {
  siteCountsForClient,
  countPreviews,
  countTrialShows,
  countUse,
  createShowWithoutAccount,
  createShowWithin,
  deletionsOf,
  deploymentsOf,
  getShow,
  previewBuildingSince,
  productionBuildsSince,
  reservePreview,
  saveShow,
  type Creation,
  type CreationCaps,
  type CreationCounts
} from './db/store';
import { HOUSE_ACCOUNT, isHouseAccount } from './house-account';
import type { Show } from './model';
import { canGoLive } from './plan';
import { pendingId, refreshDeployment } from './publish';
import { isVisitor } from './visitor';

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
/** Production builds a show may have had in a day, Publishes and hourly rebuilds included, before Update from feed is refused. */
export const BUILDS_BEFORE_NO_UPDATE = 10;
/**
 * Production builds a show may have had in a day before Publish is refused too. Far past
 * a day's editing, even with a rebuild every hour: it stops a script, not an owner.
 */
export const BUILDS_BEFORE_NO_PUBLISH = 100;
/** Photos and logos one account may upload a day, across its shows: enough for a long archive's guests in one sitting. */
export const IMAGES_PER_ACCOUNT_PER_DAY = 200;
/** A preview still building after this long is stuck, and no longer holds the show's next one. */
export const PREVIEW_STALE_MS = 10 * 60_000;

/** Photos and logos one show may upload: each stays until the show is deleted. */
export const IMAGES_PER_SHOW = 500;

/** Questions one account may have us ask Apple an hour. Finding a show takes two: its name, then its feed's id. */
export const APPLE_ASKS_PER_ACCOUNT_PER_HOUR = 40;
/** Questions to Apple a minute across every account: it turns away an address that asks too often. */
export const APPLE_ASKS_PER_MINUTE = 20;

// What a caller with no account may do (agents.ts). The numbers live in
// lib/agent-api.ts, because /agents and /openapi.json publish them and those
// pages must not pull the database in; this file is still the only one that
// applies them.
import {
  APPLE_ASKS_WITHOUT_ACCOUNT_PER_HOUR,
  APPLE_ASKS_WITHOUT_ACCOUNT_PER_MINUTE,
  BUILDS_KEPT_FOR_FIRST_PREVIEWS,
  BUILDS_WITHOUT_ACCOUNT_PER_HOUR,
  LOOKUPS_PER_CLIENT_PER_HOUR,
  LOOKUPS_PER_HOUR,
  PREVIEWS_PER_UNCLAIMED_SITE_PER_DAY,
  SITES_PER_CLIENT_PER_DAY,
  SITES_PER_CLIENT_PER_HOUR,
  SITES_PER_CLIENT_PER_HOUR_WHEN_BUSY,
  SITES_WITHOUT_ACCOUNT_PER_HOUR,
  UNCLAIMED_SITE_DAYS,
  UNCLAIMED_SITES,
  UNCLAIMED_SITES_PER_CLIENT_WHEN_BUSY
} from '../lib/agent-api';

export {
  APPLE_ASKS_WITHOUT_ACCOUNT_PER_HOUR,
  APPLE_ASKS_WITHOUT_ACCOUNT_PER_MINUTE,
  BUILDS_KEPT_FOR_FIRST_PREVIEWS,
  BUILDS_WITHOUT_ACCOUNT_PER_HOUR,
  LOOKUPS_PER_CLIENT_PER_HOUR,
  LOOKUPS_PER_HOUR,
  PREVIEWS_PER_UNCLAIMED_SITE_PER_DAY,
  SITES_PER_CLIENT_PER_DAY,
  SITES_PER_CLIENT_PER_HOUR,
  SITES_PER_CLIENT_PER_HOUR_WHEN_BUSY,
  SITES_WITHOUT_ACCOUNT_PER_HOUR,
  UNCLAIMED_SITE_DAYS,
  UNCLAIMED_SITES,
  UNCLAIMED_SITES_PER_CLIENT_WHEN_BUSY
};

// What a signed-out visitor may do on the preview page (/preview, peek.ts).
// They create nothing: a preview is a feed read and some CSS, so these bound
// reading, nothing else. Their own keys again, so a flood of visitors leaves
// both signed-in people and agents with their allowances whole.
/** Shows one client address may look up without signing in, an hour. */
export const LOOKUPS_PER_VISITOR_PER_HOUR = 20;
/** Shows every signed-out visitor together may look up an hour: the circuit breaker. */
export const LOOKUPS_BY_VISITORS_PER_HOUR = 300;
/** Questions to Apple an hour for every signed-out visitor together. */
export const APPLE_ASKS_BY_VISITORS_PER_HOUR = 200;
/** Questions to Apple a minute for every signed-out visitor together. */
export const APPLE_ASKS_BY_VISITORS_PER_MINUTE = 10;

// Messages through the contact forms of shows' sites (contact.ts).
/** Messages one visitor may send an hour, to every show together. */
export const MESSAGES_PER_VISITOR_PER_HOUR = 5;
/** Messages one show may be sent an hour, whoever they are from and wherever they go. */
export const MESSAGES_PER_SHOW_PER_HOUR = 30;
/** Webhooks one account may try out an hour. Each try is a post to an address of its choosing. */
export const WEBHOOK_TRIES_PER_ACCOUNT_PER_HOUR = 20;
// A webhook costs nothing, so those are its only caps. Without one, a message is
// an email to the show's owner, sent from the account that sends sign-in links.
// Resend's free plan sends 100 emails a day in all, so these may use half of
// them: a flood of messages must not stop anyone signing in. Raise both daily
// caps with the plan.
/** Messages one show's owner may be emailed a day, whoever they are from. */
export const EMAILED_MESSAGES_PER_SHOW_PER_DAY = 10;
/** Messages emailed a day for every show together: the circuit breaker. */
export const EMAILED_MESSAGES_PER_DAY = 50;

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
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

/** What such a creation is counted against, and which cap it reached. */
export type CreationRefusal = Refusal & { cap: 'client-hour' | 'client-day' | 'all-hour' | 'unclaimed' | 'client-share' | 'taken' };

const capsFor = (now: number) => ({
  perClientHour: SITES_PER_CLIENT_PER_HOUR,
  perClientDay: SITES_PER_CLIENT_PER_DAY,
  perHour: SITES_WITHOUT_ACCOUNT_PER_HOUR,
  unclaimed: UNCLAIMED_SITES,
  busy: { perClientHour: SITES_PER_CLIENT_PER_HOUR_WHEN_BUSY, perClientUnclaimed: UNCLAIMED_SITES_PER_CLIENT_WHEN_BUSY },
  hourAgo: new Date(now - HOUR_MS),
  dayAgo: new Date(now - DAY_MS)
});

const refused = (cap: CreationRefusal['cap'], message: string, retryAfterSeconds: number): CreationRefusal => ({
  ok: false,
  cap,
  message,
  retryAfterSeconds
});

/**
 * Which cap has no room, by the counts as they stand. The messages speak of
 * the address, not of the caller: everyone using one hosted assistant shares
 * an address, so a caller who has made nothing can still be the one refused.
 */
function capReached(counts: CreationCounts, caps: CreationCaps) {
  if (counts.clientHour >= caps.perClientHour) {
    return refused(
      'client-hour',
      `Too many sites were made from this address in the last hour (${caps.perClientHour}). Try again in an hour.`,
      HOUR_MS / 1000
    );
  }
  if (counts.clientDay >= caps.perClientDay) {
    return refused(
      'client-day',
      `Too many sites were made from this address today (${caps.perClientDay}). Try again tomorrow.`,
      DAY_MS / 1000
    );
  }
  if (counts.hour >= caps.perHour) {
    return refused('all-hour', 'A lot of sites are being created right now. Try again in a few minutes.', 5 * 60);
  }
  if (counts.unclaimed >= caps.unclaimed) {
    return refused(
      'unclaimed',
      `${caps.unclaimed} sites are waiting to be claimed. Try again once some have been claimed or have expired.`,
      HOUR_MS / 1000
    );
  }
  // The rest is shared out: the addresses that have made few still get in.
  if (counts.hour * 2 >= caps.perHour && counts.clientHour >= caps.busy.perClientHour) {
    return refused(
      'client-share',
      `A lot of sites are being created right now, and this address has made ${counts.clientHour} in the last hour. Try again in an hour.`,
      HOUR_MS / 1000
    );
  }
  if (counts.unclaimed * 2 >= caps.unclaimed && counts.clientUnclaimed >= caps.busy.perClientUnclaimed) {
    return refused(
      'client-share',
      `A lot of sites are waiting to be claimed, ${counts.clientUnclaimed} of them made from this address. Try again once some of those have been claimed or have expired.`,
      HOUR_MS / 1000
    );
  }
  return undefined;
}

/**
 * Whether a site could be created for this client at all, read before
 * anything is fetched on its behalf. The write still counts for itself, so
 * this is a door, not the lock.
 */
export async function roomForAnotherSite(client: string, now = Date.now()): Promise<Verdict | CreationRefusal> {
  const caps = capsFor(now);
  const counts = await siteCountsForClient(HOUSE_ACCOUNT.id, client, caps);
  return capReached(counts, caps) ?? OK;
}

/**
 * Records a site made without an account, unless one of those caps has no room by
 * now. The counts are in the write itself (createShowWithoutAccount), so
 * requests at once can't all pass; this then reads them to say which cap it
 * was. `taken` means the address or the Idempotency-Key is already in use.
 */
export async function addShowWithoutAccount(
  show: Show,
  creation: Creation,
  now = Date.now()
): Promise<Verdict | CreationRefusal> {
  const caps = capsFor(now);
  if (await createShowWithoutAccount(show, creation, caps)) return OK;
  const counts = await siteCountsForClient(HOUSE_ACCOUNT.id, creation.client, caps);
  return capReached(counts, caps) ?? refused('taken', 'That address or Idempotency-Key is already in use. Pick another address.', 0);
}

/**
 * Whose allowance a lookup comes out of. A caller with no account is either
 * an agent making a site or a visitor previewing one, and neither may spend
 * the other's: `key` names the budget, and a visitor's is smaller because a
 * preview is worth less than a site.
 */
const LOOKUP_BUDGETS = {
  agent: { key: 'look', perClient: LOOKUPS_PER_CLIENT_PER_HOUR, all: LOOKUPS_PER_HOUR },
  visitor: { key: 'peek', perClient: LOOKUPS_PER_VISITOR_PER_HOUR, all: LOOKUPS_BY_VISITORS_PER_HOUR }
} as const;

/** Which caller with no account is asking, for the lookup and Apple budgets. */
export type Caller = keyof typeof LOOKUP_BUDGETS;

/**
 * Whether this client may have a show looked up: a feed read, or a search at
 * Apple. Counted before anything leaves the machine, so nobody can make
 * Studio fetch addresses of their choosing without limit.
 */
export async function canLookUpShow(client: string, who: Caller = 'agent', now = Date.now()): Promise<Verdict> {
  const budget = LOOKUP_BUDGETS[who];
  for (const { key, max } of [
    { key: `${budget.key}:${client}`, max: budget.perClient },
    { key: budget.key, max: budget.all }
  ]) {
    const { count, endsAt } = await countUse(key, HOUR_MS, now);
    if (count > max) {
      const wait = Math.max(1, Math.ceil((endsAt - now) / 1000));
      return {
        ok: false,
        message: `Too many shows have been looked up from this address. Try again ${inAbout(wait)}.`,
        retryAfterSeconds: wait
      };
    }
  }
  return OK;
}

/**
 * Which keys and caps Apple's directory is asked under. Agents and visitors
 * have their own, so their searches never use up what a signed-in account, or
 * everyone, may ask.
 */
function appleBudget(accountId: string) {
  if (isVisitor(accountId)) {
    return [
      { key: 'apple:visitor', windowMs: HOUR_MS, max: APPLE_ASKS_BY_VISITORS_PER_HOUR },
      { key: 'apple:visitor:minute', windowMs: MINUTE_MS, max: APPLE_ASKS_BY_VISITORS_PER_MINUTE }
    ];
  }
  if (isHouseAccount(accountId)) {
    return [
      { key: 'apple:no-account', windowMs: HOUR_MS, max: APPLE_ASKS_WITHOUT_ACCOUNT_PER_HOUR },
      { key: 'apple:no-account:minute', windowMs: MINUTE_MS, max: APPLE_ASKS_WITHOUT_ACCOUNT_PER_MINUTE }
    ];
  }
  return [
    { key: `apple:${accountId}`, windowMs: HOUR_MS, max: APPLE_ASKS_PER_ACCOUNT_PER_HOUR },
    { key: 'apple', windowMs: MINUTE_MS, max: APPLE_ASKS_PER_MINUTE }
  ];
}

/**
 * Counts one question to Apple's directory for `account`, and says whether
 * it may be asked. An account past its own limit doesn't use up everyone's.
 */
export async function canAskApple(account: Account, now = Date.now()): Promise<Verdict> {
  if (isStaff(account)) return OK;
  for (const { key, windowMs, max } of appleBudget(account.id)) {
    const { count, endsAt } = await countUse(key, windowMs, now);
    if (count > max) {
      const wait = Math.max(1, Math.ceil((endsAt - now) / 1000));
      return {
        ok: false,
        message: `Too many searches just now. Try again ${inAbout(wait)}, or paste your show’s RSS feed address.`,
        retryAfterSeconds: wait
      };
    }
  }
  return OK;
}

/** Until the UTC day ends, which is when Resend's own daily count starts over. */
const restOfDay = (now: number) => DAY_MS - (now % DAY_MS);

type Cap = { key: string; windowMs: number; max: number; reached: string };

/** Counts one use of each cap in turn, up to the first that has no room. */
async function within(caps: Cap[], now: number): Promise<Verdict> {
  for (const { key, windowMs, max, reached } of caps) {
    const { count, endsAt } = await countUse(key, windowMs, now);
    if (count > max) {
      const wait = Math.max(1, Math.ceil((endsAt - now) / 1000));
      return { ok: false, message: `${reached} Try again ${inAbout(wait)}.`, retryAfterSeconds: wait };
    }
  }
  return OK;
}

/**
 * Counts one message from `client` to the show, and says whether to pass it
 * on. The visitor first, so one visitor's flood doesn't use up the show's.
 */
export const canSendMessage = (showId: string, client: string, now = Date.now()): Promise<Verdict> =>
  within(
    [
      { key: `contact:from:${client}`, windowMs: HOUR_MS, max: MESSAGES_PER_VISITOR_PER_HOUR, reached: 'You’ve sent a lot of messages in the last hour.' },
      { key: `contact:to:${showId}`, windowMs: HOUR_MS, max: MESSAGES_PER_SHOW_PER_HOUR, reached: 'This show is getting a lot of messages right now.' }
    ],
    now
  );

/** Counts one of those that goes by email, and says whether it may. The show first, so one show's flood doesn't use up everybody's. */
export const canEmailMessage = (showId: string, now = Date.now()): Promise<Verdict> =>
  within(
    [
      { key: `contact:email:${showId}`, windowMs: restOfDay(now), max: EMAILED_MESSAGES_PER_SHOW_PER_DAY, reached: 'This show has had a lot of messages today.' },
      { key: 'contact:email', windowMs: restOfDay(now), max: EMAILED_MESSAGES_PER_DAY, reached: 'We’ve passed on a lot of messages today.' }
    ],
    now
  );

/** Counts one webhook that `account` tries out, and says whether it may. */
export const canTryWebhook = async (account: Account, now = Date.now()): Promise<Verdict> =>
  isStaff(account)
    ? OK
    : within([{ key: `webhook:${account.id}`, windowMs: HOUR_MS, max: WEBHOOK_TRIES_PER_ACCOUNT_PER_HOUR, reached: 'You’ve tried a lot of webhooks in the last hour.' }], now);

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
  if (isHouseAccount(account.id)) return buildsWithoutAccount(account.id, show.id, now);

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

  // Everyone's, the house account left out: a flood of sites made without an
  // account must not stop a signed-in person previewing their own show.
  const site = await countPreviews({ exceptFor: HOUSE_ACCOUNT.id, since: hour });
  return site.count >= TRIAL_PREVIEWS_PER_HOUR ? BUSY : OK;
}

/**
 * The build caps for a site with no account behind it: this site today, and all of them this hour.
 * A site that has had a preview leaves room in the hour for the ones that have not.
 */
async function creationCaps(houseId: string, showId: string, now: number) {
  const before = await countPreviews({ countedFor: houseId, showId, since: new Date(0) });
  const { day, hour } = since(now);
  const rebuilds = {
    countedFor: houseId,
    rebuilds: true,
    since: hour,
    max: BUILDS_WITHOUT_ACCOUNT_PER_HOUR - BUILDS_KEPT_FOR_FIRST_PREVIEWS
  };
  return [
    { countedFor: houseId, showId, since: day, max: PREVIEWS_PER_UNCLAIMED_SITE_PER_DAY },
    { countedFor: houseId, since: hour, max: BUILDS_WITHOUT_ACCOUNT_PER_HOUR },
    ...(before.count > 0 ? [rebuilds] : [])
  ];
}

/** Whether a site with no account behind it may build a preview, and why not. */
async function buildsWithoutAccount(houseId: string, showId: string, now: number): Promise<Verdict> {
  const [site, ...hourly] = await creationCaps(houseId, showId, now);
  const today = await countPreviews(site);
  if (today.count >= site.max) {
    const wait = secondsUntil(today.oldest, DAY_MS, now);
    return {
      ok: false,
      message: `This site has had ${site.max} previews today. Try again ${inAbout(wait)}.`,
      retryAfterSeconds: wait
    };
  }
  for (const cap of hourly) {
    if ((await countPreviews(cap)).count >= cap.max) return BUSY;
  }
  return OK;
}

/**
 * Whether `account` may rebuild `show` from its feed with nothing to publish,
 * and why not. Publish's own cap is far higher, so a day's many edits don't hold back a fix.
 * The route asks underUpdateCap again as the build is recorded.
 */
export async function canUpdate(account: Account, show: Show, now = Date.now()): Promise<Verdict> {
  // Asked of the host, since nobody may have watched the last one finish.
  const building = (await deploymentsOf(show.id)).filter((d) => d.target === 'production' && d.state === 'building');
  const states = await Promise.all(building.map(({ id }) => refreshDeployment(id)));
  if (states.some((d) => d?.state === 'building')) {
    return { ok: false, message: 'Your site is already being built. Try again once it’s done.', retryAfterSeconds: 30 };
  }
  return underUpdateCap(account, show, now);
}

/** Whether the show has had fewer builds today than stop an update. */
export const underUpdateCap = (account: Account, show: Show, now = Date.now()) =>
  underBuildCap(account, show, BUILDS_BEFORE_NO_UPDATE, now);

/** Whether the show has had fewer builds today than stop a Publish. */
export const underPublishCap = (account: Account, show: Show, now = Date.now()) =>
  underBuildCap(account, show, BUILDS_BEFORE_NO_PUBLISH, now);

async function underBuildCap(account: Account, show: Show, max: number, now: number): Promise<Verdict> {
  if (isStaff(account)) return OK;
  const builds = await productionBuildsSince(show.id, since(now).day);
  // Other builds can take it past this limit: the one whose end leaves room.
  const last = builds.at(-max);
  if (!last) return OK;
  const wait = secondsUntil(last, DAY_MS, now);
  return {
    ok: false,
    message: `Your site has been built ${builds.length} times today. Try again ${inAbout(wait)}. New episodes still appear on their own.`,
    retryAfterSeconds: wait
  };
}

/** Counts one picture `account` is about to store, and says whether it may. */
export async function canStoreImage(account: Account, now = Date.now()): Promise<Verdict> {
  if (isStaff(account)) return OK;
  const { count, endsAt } = await countUse(`image:${account.id}`, DAY_MS, now);
  if (count <= IMAGES_PER_ACCOUNT_PER_DAY) return OK;
  const wait = Math.max(1, Math.ceil((endsAt - now) / 1000));
  return {
    ok: false,
    message: `You’ve uploaded ${IMAGES_PER_ACCOUNT_PER_DAY} pictures today. Try again ${inAbout(wait)}.`,
    retryAfterSeconds: wait
  };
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
      caps: !limited
        ? []
        : isHouseAccount(account.id)
          ? await creationCaps(account.id, show.id, now)
          : [
              { countedFor: account.id, showId: show.id, since: day, max: PREVIEWS_PER_SHOW_PER_DAY },
              { countedFor: account.id, since: hour, max: TRIAL_PREVIEWS_PER_ACCOUNT_PER_HOUR },
              { exceptFor: HOUSE_ACCOUNT.id, since: hour, max: TRIAL_PREVIEWS_PER_HOUR }
            ]
    }
  );
  if (made) return { ok: true, reserved };
  // Another request got there first, or the show was claimed.
  const after = await canPreview(account, show, now);
  return after.ok ? { ok: false, message: 'Your show just changed. Reload and try again.', retryAfterSeconds: 0 } : after;
}
