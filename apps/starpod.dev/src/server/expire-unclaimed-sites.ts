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
import { HOUSE_ACCOUNT } from './house-account';
import { UNCLAIMED_SITE_DAYS } from './limits';
import { releaseLock, waitForLock } from './lock';
import { platform } from './platform';
import { loaded } from './platform/on-first-call';

const DAY_MS = 24 * 60 * 60_000;

/** How long the pass waits for a lock a request still holds: the next pass gets that site. */
const PATIENCE_MS = 0;

/**
 * Removes every unclaimed site that is older than UNCLAIMED_SITE_DAYS, and
 * answers with the addresses that are free again. One whose project or row
 * would not go is logged and left to the next pass.
 */
export async function expireUnclaimedSites(now = Date.now()): Promise<string[]> {
  const before = new Date(now - UNCLAIMED_SITE_DAYS * DAY_MS);
  const sites = await expiredUnclaimedSites(HOUSE_ACCOUNT.id, before);
  if (sites.length === 0) return [];
  await loaded(platform.hosting);
  const gone: string[] = [];
  for (const site of sites) {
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
