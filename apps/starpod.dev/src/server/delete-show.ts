// Deleting a show. Its owner's request marks it deleted, and nothing shows it
// from then on; deleteShow then removes everything it had. Each step works
// from what is still there, so one that failed or stopped halfway is
// finished by the hourly pass.
import { COUNTED_MS } from './cleanup';
import { deletedShows, deleteDomain, domainsOf, forgetDeletedShow, markDeleted, renewLock, type LockKind } from './db/store';
import { detach } from './domains';
import { releaseLock, waitForLock } from './lock';
import type { Show } from './model';
import { imagesOf } from './photos';
import { platform } from './platform';
import { loaded } from './platform/on-first-call';

/**
 * Removes what a show marked deleted still has: its hosting project with
 * every build and domain, its photos and logos, then its records, which go
 * last because they are how the rest is found. Its row, and so its address,
 * stays until no limit counts its previews. Does nothing for a show not
 * marked deleted, or already gone.
 *
 * Under both of the show's locks: a request that began before the show was
 * deleted may be setting up its project or changing its domain. No other can
 * take them since (takeLock).
 */
export async function deleteShow(id: string, patienceMs = 0): Promise<void> {
  if ((await deletedShows(id)).length === 0) return;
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
    const failed = await platform.hosting.deleteProject(show, fence).then(
      () => null,
      (error: unknown) => ({ error })
    );
    for (const { name } of await domainsOf(id)) {
      // A project that stays must let go of its owner's domain, which they may want on another show.
      if (failed && show.projectId) await detach(show.projectId, name, fence);
      await deleteDomain(id, name, token);
    }
    if (failed) throw failed.error;
    await platform.storage.deleteImages(await imagesOf(id));
    await forgetDeletedShow(id, new Date(Date.now() - COUNTED_MS));
  } finally {
    for (const kind of held) await releaseLock(kind, id, token);
  }
}

/**
 * Deletes the show for its owner, unless a subscription is paying for it, or paused, or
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
  for (const { id, slug } of await deletedShows()) {
    await deleteShow(id).catch((error: unknown) => console.error(`[delete-show] could not finish deleting ${slug}`, error));
  }
}
