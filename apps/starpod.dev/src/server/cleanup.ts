// Deletes the builds a show no longer needs, so storage does not grow with
// every publish. What to delete is worked out from what the host has now, so
// a pass that fails or stops halfway is finished by the next one.
import { deploymentsOf, forgetDeployments, getShow } from './db/store';
import { unrecorded } from './deployment';
import type { Deployment } from './model';
import { hasEnded } from './plan';
import { platform } from './platform';
import type { HostBuild } from './platform/types';
import { failedRebuild } from './rebuilds';

/** How long a production build has been ready before it can go: until then the host may be about to serve it. */
export const SETTLED_MS = 10 * 60_000;
/** The most one pass deletes, so a long backlog can't hold up the request it runs in. */
export const DELETES_PER_PASS = 10;
/** The most the hourly pass deletes, over all shows. Vercel allows a team 200 in ten minutes, publishes included. */
export const DELETES_PER_HOUR = 100;
/** Deletions left to the passes that share it. */
export type Budget = { left: number };
/** The longest window limits.ts counts previews over. */
export const COUNTED_MS = 24 * 60 * 60_000;

type Target = { id: string; state: HostBuild['state'] } | null;

/**
 * The builds to delete, oldest first. Kept are:
 *
 * - production's target as the host reports it, and the newest ready
 *   production build, which the host may be about to serve;
 * - the build of the site before the target, to roll back to, but none once
 *   an ended plan's site serves the offline page (a paused plan's keeps it);
 * - the newest ready preview Studio has a record of, the one its pages show;
 * - the newest failed build of each target, while nothing newer was built;
 * - every build still under way, on the host or in Studio's records.
 *
 * `deployments` is Studio's records, newest first.
 */
export function supersededBuilds(
  builds: HostBuild[],
  target: Target,
  deployments: Deployment[],
  { ended, now }: { ended: boolean; now: number }
): HostBuild[] {
  const underWay = new Set(deployments.filter((d) => d.state === 'building').map((d) => d.id));
  const settled = builds
    .filter((b) => b.state !== 'building' && !underWay.has(b.id) && !(b.ref && underWay.has(b.ref)))
    .sort((a, b) => a.createdAt - b.createdAt);
  const ready = (kind: HostBuild['target']) => settled.filter((b) => b.target === kind && b.state === 'ready');
  const recordOf = (b: HostBuild) => deployments.find((d) => d.id === b.id);
  const superseded = new Set(
    settled.filter((b) => b.state === 'failed' && builds.some((o) => o.target === b.target && o.createdAt > b.createdAt))
  );

  // While the target is building or has failed, visitors get some older ready
  // build, and the host doesn't say which: none of them can go.
  const serving = target?.state === 'ready' ? builds.find((b) => b.id === target.id) : undefined;
  if (serving) {
    const production = ready('production');
    const isSite = (b: HostBuild) => {
      const record = recordOf(b);
      return record !== undefined && !record.offline;
    };
    const rollback = production.findLast((b) => b.createdAt < serving.createdAt && isSite(b));
    const kept = new Set([serving, production.at(-1), !ended || isSite(serving) ? rollback : undefined]);
    for (const b of production) {
      if (!kept.has(b) && now - (b.readyAt ?? b.createdAt) >= SETTLED_MS) superseded.add(b);
    }
  }

  const shown = deployments
    .filter((d) => d.target === 'preview' && d.state === 'ready')
    .map((d) => builds.find((b) => b.id === d.id))
    .find((b) => b !== undefined);
  if (shown) for (const b of ready('preview')) if (b.createdAt < shown.createdAt) superseded.add(b);

  return settled.filter((b) => superseded.has(b) && b.id !== target?.id);
}

/**
 * Deletes the show's superseded builds, and the records of builds the host
 * no longer has. Never throws: a build that could not be deleted is logged,
 * and the hourly pass tries again.
 */
export async function deleteOldBuilds(showId: string, budget: Budget = { left: DELETES_PER_PASS }): Promise<void> {
  try {
    const show = await getShow(showId);
    if (!show?.projectId) return;
    const { projectId } = show;
    // Records before the host's list: a build recorded in between must not look gone.
    const deployments = await deploymentsOf(showId);
    const target = await platform.hosting.productionDeployment(projectId);
    const builds = await platform.hosting.listDeployments(projectId);
    // A list without production's own target is not the whole list.
    if (target && !builds.some((b) => b.id === target.id)) return;
    const superseded = supersededBuilds(builds, target, deployments, { ended: hasEnded(show.plan), now: Date.now() });

    const onHost = new Set(builds.map((b) => b.id));
    for (const build of superseded.slice(0, DELETES_PER_PASS)) {
      try {
        // Asked again right before: someone may be rolling production back by hand.
        if (build.target === 'production') {
          const now = await platform.hosting.productionDeployment(projectId);
          if (now?.id !== target?.id || now?.state !== target?.state) continue;
        }
        if (budget.left <= 0) break;
        budget.left -= 1;
        await platform.hosting.deleteDeployment(build.id);
        onHost.delete(build.id);
      } catch (error) {
        console.error(`[cleanup] could not delete build ${build.id} of ${show.slug}`, error);
      }
    }
    // The failure a rebuild counts on from (rebuilds.ts) keeps its record.
    const counting = failedRebuild(deployments, show.publication?.seq ?? 0)?.id;
    // So does a production build never recorded under its host ID, which may
    // be serving all the same (mayServe).
    const gone = deployments.filter(
      (d) => !onHost.has(d.id) && d.id !== counting && !(unrecorded(d.id) && d.target === 'production')
    );
    await forgetDeployments(gone.map((d) => d.id), new Date(Date.now() - COUNTED_MS));
  } catch (error) {
    console.error(`[cleanup] could not check the old builds of show ${showId}`, error);
  }
}
