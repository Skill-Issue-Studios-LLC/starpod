// Agent-made sites nobody claimed go after UNCLAIMED_SITE_DAYS, so no address
// and no hosting project is held for a podcaster who never asked for one.
// The hourly pass removes the project first, then the row, which frees the
// address: the row is how the project is found, so a failure in between
// leaves the next pass something to finish. Both of the show's locks are
// held throughout, and the delete checks again in its own write that the
// show is still the house account's, still a trial and still unclaimed, so a
// claim that lands meanwhile keeps the site (claimShow needs the same domain
// lock). Shaped after the deletion in #222 (delete-shows), so the two merge.
import { deleteUnclaimedShow, expiredUnclaimedSites, renewLock, type AgentSite, type LockKind } from './db/store';
import { expiryCutoff, HOUSE_ACCOUNT } from './house-account';
import { releaseLock, waitForLock } from './lock';
import { platform } from './platform';
import { loaded } from './platform/on-first-call';

/** How long the pass waits for a lock a request still holds: the next pass gets that site. */
const PATIENCE_MS = 0;

/** How long the pass keeps starting removals: the rest of the hourly run shares its function's five minutes. */
const BUDGET_MS = 60_000;

const HOUR_MS = 60 * 60_000;

/**
 * Removes every unclaimed site that is older than UNCLAIMED_SITE_DAYS, and
 * answers with the addresses that are free again. One whose project or row
 * would not go is logged and left to the next pass, as is what the budget
 * has no time for. A site this old can't be claimed (claimableBy), so one half
 * removed is never handed to anybody.
 */
export async function expireUnclaimedSites(now = Date.now()): Promise<string[]> {
  const before = expiryCutoff(now);
  const sites = await expiredUnclaimedSites(HOUSE_ACCOUNT.id, before);
  if (sites.length === 0) return [];
  await loaded(platform.hosting);
  const gone: string[] = [];
  const deadline = Date.now() + BUDGET_MS;
  // Each hour starts one site further on, so a few that fail slowly every time
  // can't use up every pass's budget and keep the rest from their turn.
  const first = Math.floor(now / HOUR_MS) % sites.length;
  for (const site of [...sites.slice(first), ...sites.slice(0, first)]) {
    if (Date.now() >= deadline) break;
    try {
      if (await expire(site, before)) gone.push(site.slug);
    } catch (error) {
      console.error(`[unclaimed] could not expire ${site.slug}`, error);
    }
  }
  return gone;
}

async function expire(site: AgentSite, before: Date): Promise<boolean> {
  const token = crypto.randomUUID();
  const held: LockKind[] = [];
  // Renewed right before each write at Vercel, so a holder that stalled past
  // its lease can't delete a project the next holder is deploying to.
  const fence = async () => {
    for (const kind of held) {
      if (!(await renewLock(kind, site.id, token))) throw new Error(`The ${kind} lock of ${site.slug} was taken over`);
    }
  };
  try {
    for (const kind of ['submit', 'domain'] as const) {
      // A request still holds it: a build going out, or a claim landing. Either
      // way the site is in use, and the next pass looks again.
      if (!(await waitForLock(kind, site.id, token, PATIENCE_MS))) return false;
      held.push(kind);
    }
    // Again under the locks: a claim may have landed since the list was read,
    // and then the site is its owner's and its project stays.
    const [still] = await expiredUnclaimedSites(HOUSE_ACCOUNT.id, before, site.id);
    if (!still) return false;
    await platform.hosting.deleteProject(still, fence);
    return await deleteUnclaimedShow(HOUSE_ACCOUNT.id, still, before, token);
  } finally {
    for (const kind of held) await releaseLock(kind, site.id, token);
  }
}
