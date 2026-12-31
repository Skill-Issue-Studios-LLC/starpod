// Deleting a show. Its owner's request marks it deleted, and from then on
// nothing shows it or saves to it; deleteShow then removes everything it had.
// Each step works from what is still there, and on its own, so one that
// failed or stopped halfway holds up no other, and the hourly pass finishes it.
import {
  deletedShows,
  deleteDomain,
  domainsOf,
  emptyDeletedShow,
  forgetDeletedShow,
  forgetProject,
  markDeleted,
  renewLock,
  type LockKind
} from './db/store';
import { DELETED_KEPT_MS } from './limits';
import { releaseLock, waitForLock } from './lock';
import type { Show } from './model';
import { imagesOf } from './photos';
import { platform } from './platform';
import { loaded } from './platform/on-first-call';

/**
 * Removes what a show marked deleted still has: its site, its photos and
 * logos, its settings and its subscriptions. The row goes once all of them
 * have, since it is how the rest is found, and with it the address. Does
 * nothing for a show not marked deleted, or already gone.
 */
export async function deleteShow(id: string, patienceMs = 0): Promise<void> {
  if ((await deletedShows(id)).length === 0) return;
  const removed = await Promise.allSettled([
    removeSite(id, patienceMs),
    removeImages(id),
    emptyDeletedShow(id),
    endSubscriptions(id)
  ]);
  const failures = removed.flatMap((r) => (r.status === 'rejected' ? [r.reason as unknown] : []));
  if (failures.length > 0) throw new AggregateError(failures, `Show ${id} is not all gone`);
  await forgetDeletedShow(id, new Date(Date.now() - DELETED_KEPT_MS));
}

/**
 * What PLATFORM.md has staff put before a deleted show's project ID for a
 * rollback, so that the older version finds no project to change.
 */
const PUT_AWAY = 'put-away:';

/**
 * Removes the show's hosting project with every build and domain.
 *
 * Under both of the show's locks: a request that began before the show was
 * deleted may be setting up its project or changing its domain. No other can
 * take them since (takeLock).
 */
async function removeSite(id: string, patienceMs: number): Promise<void> {
  await loaded(platform.hosting);
  const token = crypto.randomUUID();
  const held: LockKind[] = [];
  const fence = async () => {
    for (const kind of held) {
      if (!(await renewLock(kind, id, token))) throw new Error(`The ${kind} lock of show ${id} was taken over`);
    }
  };
  try {
    for (const kind of ['submit', 'domain'] as const) {
      if (!(await waitForLock(kind, id, token, patienceMs, true))) throw new Error(`The ${kind} lock of show ${id} is held`);
      held.push(kind);
    }
    // Read under the locks: the last holder may have saved the project.
    const [show] = await deletedShows(id);
    if (!show) return;
    // Vercel would answer that there is no such project, which reads as already gone.
    if (show.projectId?.startsWith(PUT_AWAY)) throw new Error(`The project of show ${id} is still put away for a rollback`);
    const failed = await platform.hosting.deleteProject(show, fence).then(
      () => null,
      (error: unknown) => ({ error })
    );
    // A project that stays may not be the show's, so nothing on it is touched. The record of the domain that is on it,
    // or that a stalled request may yet put there, stays until the project goes. One never recorded has no domain on it.
    if (!failed || !show.projectId) {
      for (const { name } of await domainsOf(id)) await deleteDomain(id, name, token);
    }
    if (failed) throw failed.error;
    await forgetProject(id);
  } finally {
    for (const kind of held) await releaseLock(kind, id, token);
  }
}

const removeImages = async (id: string) => platform.storage.deleteImages(await imagesOf(id));

/**
 * Revokes any subscription the show still has at Polar. The webhook does so
 * for a checkout paid after the show was deleted, and leaves it to this if it
 * can't. One that can't be revoked now doesn't hold up the others.
 */
async function endSubscriptions(id: string): Promise<void> {
  const open = await platform.billing.openSubscriptions(id);
  const revoked = await Promise.allSettled(
    open.map((subscriptionId) => {
      console.warn(`[billing] revoking ${subscriptionId}: show ${id} was deleted`);
      return platform.billing.revokeSubscription(subscriptionId);
    })
  );
  const failures = revoked.flatMap((r, i) =>
    r.status === 'rejected' ? [new Error(`Could not revoke ${open[i]}`, { cause: r.reason })] : []
  );
  if (failures.length > 0) throw new AggregateError(failures, `Subscriptions of show ${id} are still open`);
}

/**
 * Deletes the show for its owner, unless a subscription is paying for it, or
 * paused, or it is no longer theirs, and says whether it did. What can't be
 * removed right now, the hourly pass removes.
 */
export async function deleteForOwner(show: Show): Promise<boolean> {
  if (!(await markDeleted(show.id, show.ownerId))) return false;
  await deleteShow(show.id, 10_000).catch((error: unknown) =>
    console.error(`[delete-show] could not finish deleting ${show.slug}; the hourly pass will`, error)
  );
  return true;
}

/** How long the hourly pass waits for deletions: the rest of its five minutes is for live shows. */
const PASS_MS = 60_000;

/**
 * Finishes the deletions that stopped halfway, removes what has arrived for
 * deleted shows since, and forgets the ones whose time is up. One still
 * under way after a minute goes on beside the rest of the pass, and if it
 * is cut off, a later pass finishes it. The ones not reached come first on
 * the next.
 */
export async function finishDeletions(): Promise<void> {
  const shows = await deletedShows();
  let over = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      over = true;
      resolve();
    }, PASS_MS);
  });
  try {
    for (const [done, { id, slug }] of shows.entries()) {
      const deletion = deleteShow(id).catch((error: unknown) =>
        console.error(`[delete-show] could not finish deleting ${slug}`, error)
      );
      await Promise.race([deletion, deadline]);
      if (over) {
        console.warn(`[delete-show] out of time with ${shows.length - done} of ${shows.length} deleted shows to finish`);
        return;
      }
    }
  } finally {
    clearTimeout(timer);
  }
}
