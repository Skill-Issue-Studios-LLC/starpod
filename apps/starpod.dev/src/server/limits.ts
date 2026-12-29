// Every cap on what accounts may build, so bots can't run up the
// hosting bill. Routes ask here before a preview build or a new show; the
// numbers live nowhere else. A show and a preview are each recorded by a
// write that checks the counts itself, before anything is built, so requests
// at once can't all pass. What an account made and built stays its own when
// a claim moves the show, so two accounts can't pass shows back and forth to
// start over, and whoever claims one starts with nothing counted. Nobody
// signs in for an agent-made site (agents.ts), so those have caps of their
// own, counted per client address and across every agent, and kept apart from
// what signed-in people may build.
import {
  agentSiteCounts,
  countPreviews,
  countTrialShows,
  countUse,
  createAgentShowWithin,
  createShowWithin,
  deploymentsOf,
  getShow,
  previewBuildingSince,
  productionBuildsSince,
  reservePreview,
  saveShow,
  type AgentStamp
} from './db/store';
import { HOUSE_ACCOUNT, isAgentAccount } from './house-account';
import type { Show } from './model';
import { canGoLive } from './plan';
import { pendingId, refreshDeployment } from './publish';

/** Shows one account may create that are still on a trial. */
export const TRIAL_SHOWS_PER_ACCOUNT = 2;
/** Preview builds of one unpaid show a day, by one account. */
export const PREVIEWS_PER_SHOW_PER_DAY = 20;
/** Preview builds of unpaid shows one account may start an hour: what stops a bad actor first. */
export const TRIAL_PREVIEWS_PER_ACCOUNT_PER_HOUR = 10;
/** Preview builds an hour across every unpaid show: the circuit breaker. */
export const TRIAL_PREVIEWS_PER_HOUR = 200;
/** Production builds a show may have had in a day, Publishes and hourly rebuilds included, before Update from feed is refused. */
export const BUILDS_BEFORE_NO_UPDATE = 10;
/** A preview still building after this long is stuck, and no longer holds the show's next one. */
export const PREVIEW_STALE_MS = 10 * 60_000;

/** Questions one account may have us ask Apple an hour. Finding a show takes two: its name, then its feed's id. */
export const APPLE_ASKS_PER_ACCOUNT_PER_HOUR = 40;
/** Questions to Apple a minute across every account: it turns away an address that asks too often. */
export const APPLE_ASKS_PER_MINUTE = 20;

// What agents may do (agents.ts). Nobody signs in for these, so the counts
// are per client address and for every agent at once, and they are the
// agents' own: a flood of them leaves signed-in people's allowance whole.
/** Sites one client address may have agents create an hour. */
export const AGENT_SITES_PER_CLIENT_PER_HOUR = 5;
/** Sites one client address may have agents create a day. */
export const AGENT_SITES_PER_CLIENT_PER_DAY = 20;
/** Sites every agent together may create an hour: the circuit breaker. */
export const AGENT_SITES_PER_HOUR = 20;
/** Agent sites nobody has claimed, at once. Each holds an address and a hosting project until it expires. */
export const AGENT_SITES_UNCLAIMED = 200;
/** Preview builds of one agent site a day. */
export const AGENT_PREVIEWS_PER_SITE_PER_DAY = 20;
/** Preview builds every agent together may start an hour. */
export const AGENT_BUILDS_PER_HOUR = 60;
/** Questions to Apple an hour for every agent together: their own budget, not an account's. */
export const AGENT_APPLE_ASKS_PER_HOUR = 60;
/** Questions to Apple a minute for every agent together. */
export const AGENT_APPLE_ASKS_PER_MINUTE = 10;
/** How long an unclaimed agent site lives before the hourly pass removes it. */
export const AGENT_SITE_DAYS = 14;

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;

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
  // Nothing frees up with time: a show subscribes or stays.
  retryAfterSeconds: 0
};

/** Whether `account` may create another show: asked before its feed is read. */
export async function canCreateShow(account: Account): Promise<Verdict> {
  if (isStaff(account)) return OK;
  return (await countTrialShows(account.id)) < TRIAL_SHOWS_PER_ACCOUNT ? OK : TOO_MANY_SHOWS;
}

/** Records the account's new show, unless it has its limit by now. */
export async function addShow(account: Account, show: Show): Promise<Verdict> {
  if (isStaff(account)) {
    await saveShow(show);
    return OK;
  }
  return (await createShowWithin(show, TRIAL_SHOWS_PER_ACCOUNT)) ? OK : TOO_MANY_SHOWS;
}

/** What an agent's creation is counted against, and which cap it reached. */
export type AgentRefusal = Refusal & { cap: 'client-hour' | 'client-day' | 'all-hour' | 'unclaimed' | 'taken' };

/**
 * Records an agent-made site, unless one of the agent caps has no room by
 * now. The counts are in the write itself (createAgentShowWithin), so
 * requests at once can't all pass; this then reads them to say which cap it
 * was. `taken` means the address or the Idempotency-Key is already in use.
 */
export async function addAgentShow(show: Show, agent: AgentStamp, now = Date.now()): Promise<Verdict | AgentRefusal> {
  const window = { hourAgo: new Date(now - HOUR_MS), dayAgo: new Date(now - DAY_MS) };
  const caps = {
    perClientHour: AGENT_SITES_PER_CLIENT_PER_HOUR,
    perClientDay: AGENT_SITES_PER_CLIENT_PER_DAY,
    perHour: AGENT_SITES_PER_HOUR,
    unclaimed: AGENT_SITES_UNCLAIMED,
    ...window
  };
  if (await createAgentShowWithin(show, agent, caps)) return OK;
  const counts = await agentSiteCounts(HOUSE_ACCOUNT.id, agent.client, window);
  const refused = (cap: AgentRefusal['cap'], message: string, retryAfterSeconds: number): AgentRefusal => ({
    ok: false,
    cap,
    message,
    retryAfterSeconds
  });
  if (counts.clientHour >= caps.perClientHour) {
    return refused('client-hour', `You can create ${caps.perClientHour} sites an hour. Try again in an hour.`, HOUR_MS / 1000);
  }
  if (counts.clientDay >= caps.perClientDay) {
    return refused('client-day', `You can create ${caps.perClientDay} sites a day. Try again tomorrow.`, DAY_MS / 1000);
  }
  if (counts.hour >= caps.perHour) {
    return refused('all-hour', 'Agents are creating a lot of sites right now. Try again in a few minutes.', 5 * 60);
  }
  if (counts.unclaimed >= caps.unclaimed) {
    return refused(
      'unclaimed',
      `${caps.unclaimed} agent-made sites are waiting to be claimed. Try again once some have been claimed or have expired.`,
      HOUR_MS / 1000
    );
  }
  return refused('taken', 'That address or Idempotency-Key is already in use. Pick another address.', 0);
}

/**
 * Counts one question to Apple's directory for `account`, and says whether
 * it may be asked. An account past its own limit doesn't use up everyone's.
 */
export async function canAskApple(account: Account, now = Date.now()): Promise<Verdict> {
  if (isStaff(account)) return OK;
  // Agents have their own keys, so their searches never use up what a
  // signed-in account, or everyone, may ask.
  const budget = isAgentAccount(account.id)
    ? [
        { key: 'apple:agents', windowMs: HOUR_MS, max: AGENT_APPLE_ASKS_PER_HOUR },
        { key: 'apple:agents:minute', windowMs: MINUTE_MS, max: AGENT_APPLE_ASKS_PER_MINUTE }
      ]
    : [
        { key: `apple:${account.id}`, windowMs: HOUR_MS, max: APPLE_ASKS_PER_ACCOUNT_PER_HOUR },
        { key: 'apple', windowMs: MINUTE_MS, max: APPLE_ASKS_PER_MINUTE }
      ];
  for (const { key, windowMs, max } of budget) {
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
  if (isAgentAccount(account.id)) return agentBuilds(account.id, show.id, now);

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

  // Everyone's, the agents left out: a flood of theirs must not stop a
  // signed-in person previewing their own show.
  const site = await countPreviews({ exceptFor: HOUSE_ACCOUNT.id, since: hour });
  return site.count >= TRIAL_PREVIEWS_PER_HOUR ? BUSY : OK;
}

/** The agents' own build caps: this site today, and every agent's this hour. */
const agentCaps = (houseId: string, showId: string, now: number) => [
  { countedFor: houseId, showId, since: since(now).day, max: AGENT_PREVIEWS_PER_SITE_PER_DAY },
  { countedFor: houseId, since: since(now).hour, max: AGENT_BUILDS_PER_HOUR }
];

/** Whether an agent may build a preview of its site, and why not. */
async function agentBuilds(houseId: string, showId: string, now: number): Promise<Verdict> {
  const [site, all] = agentCaps(houseId, showId, now);
  const today = await countPreviews(site);
  if (today.count >= site.max) {
    const wait = secondsUntil(today.oldest, DAY_MS, now);
    return {
      ok: false,
      message: `This site has had ${site.max} previews today. Try again ${inAbout(wait)}.`,
      retryAfterSeconds: wait
    };
  }
  const hour = await countPreviews(all);
  return hour.count >= all.max ? BUSY : OK;
}

/**
 * Whether `account` may rebuild `show` from its feed with nothing to publish,
 * and why not. Publish has no cap, so a day's many edits never hold back a fix.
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
export async function underUpdateCap(account: Account, show: Show, now = Date.now()): Promise<Verdict> {
  if (isStaff(account)) return OK;
  const builds = await productionBuildsSince(show.id, since(now).day);
  // Publish has no cap, so there can be more than the limit: the one whose end leaves room.
  const last = builds.at(-BUILDS_BEFORE_NO_UPDATE);
  if (!last) return OK;
  const wait = secondsUntil(last, DAY_MS, now);
  return {
    ok: false,
    message: `Your site has been built ${builds.length} times today. Try again ${inAbout(wait)}. New episodes still appear on their own.`,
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
        : isAgentAccount(account.id)
          ? agentCaps(account.id, show.id, now)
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
