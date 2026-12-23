// Deleting a show. Its owner's request marks it deleted, and nothing shows it
// from then on; deleteShow then removes everything it had. Each step works
// from what is still there, so one that failed or stopped halfway is
// finished by the hourly pass.
import { COUNTED_MS } from './cleanup';
import { domainsOf, emptyDeletedShow, forgetEmptiedShows, markDeleted, showsToDelete, type LockKind } from './db/store';
import { detach } from './domains';
import { releaseLock, waitForLock } from './lock';
import type { Show } from './model';
import { deleteImagesOf } from './photos';
import { platform } from './platform';
import { loaded } from './platform/on-first-call';

/**
 * Removes what a show marked deleted still has: its domains, its hosting
 * project with every build, its photos and logos, then its records, which go
 * last because they are how the rest is found, and because its address must
 * not go to another show while its project has the name. Does nothing for a
 * show not marked deleted, or already gone.
 *
 * Under both of the show's locks: a request that began before the show was
 * deleted may be setting up its project or changing its domain. No other can
 * take them since (takeLock).
 */
export async function deleteShow(id: string, patienceMs = 0): Promise<void> {
  if ((await showsToDelete(id)).length === 0) return;
  await loaded(platform.hosting);
  const token = crypto.randomUUID();
  const held: LockKind[] = [];
  try {
    for (const kind of ['submit', 'domain'] as const) {
      if (!(await waitForLock(kind, id, token, patienceMs, true))) throw new Error(`The ${kind} lock of show ${id} is held`);
      held.push(kind);
    }
    // Read under the locks: the last holder may have saved the project.
    const [show] = await showsToDelete(id);
    if (!show) return;
    if (show.projectId) {
      for (const { name } of await domainsOf(id)) await detach(show.projectId, name, async () => {});
    }
    await platform.hosting.deleteProject(show);
    await deleteImagesOf(id);
    await emptyDeletedShow(id);
  } finally {
    for (const kind of held) await releaseLock(kind, id, token);
  }
  await forgetEmptiedShows(new Date(Date.now() - COUNTED_MS));
}

/**
 * Deletes the show for its owner, unless a subscription is paying for it or
 * it is no longer theirs, and says whether it did. What can't be removed
 * right now, the hourly pass removes.
 */
export async function deleteForOwner(show: Show): Promise<boolean> {
  if (!(await markDeleted(show.id, show.ownerId))) return false;
  await deleteShow(show.id, 10_000).catch((error: unknown) =>
    console.error(`[delete-show] could not finish deleting ${show.slug}; the hourly pass will`, error)
  );
  return true;
}

/** Finishes the deletions that stopped halfway, and forgets the shows with nothing left to count. */
export async function finishDeletions(): Promise<void> {
  for (const { id, slug } of await showsToDelete()) {
    await deleteShow(id).catch((error: unknown) => console.error(`[delete-show] could not finish deleting ${slug}`, error));
  }
  await forgetEmptiedShows(new Date(Date.now() - COUNTED_MS));
}
