// Waiting for and letting go of a show's leased locks (see takeLock).
import { getShow, releaseLock as release, takeLock, type LockKind } from './db/store';

/** Takes the show's lock, trying for up to `patienceMs`. Only `deleting` gets a deleted show's. */
export async function waitForLock(
  kind: LockKind,
  showId: string,
  token: string,
  patienceMs: number,
  deleting = false
): Promise<boolean> {
  const until = Date.now() + patienceMs;
  for (;;) {
    if (await takeLock(kind, showId, token, deleting)) return true;
    if (Date.now() >= until || (!deleting && !(await getShow(showId)))) return false;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
}

/** Lets the lock go; a failure only delays the next holder until the lease lapses. */
export const releaseLock = (kind: LockKind, showId: string, token: string) =>
  release(kind, showId, token).catch((error: unknown) =>
    console.error(`[lock] could not release the ${kind} lock of show ${showId}`, error)
  );
