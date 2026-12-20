// Claim links: a trial show's owner hands the show to whoever opens the link
// and signs in. The token is a bearer secret, kept plain so the owner can
// copy the link again; it names a trial show with no billing attached.
import { randomBytes } from 'node:crypto';

import { claimShow } from './db/store';
import { releaseLock, waitForLock } from './lock';
import type { Show } from './model';

export const newClaimToken = () => randomBytes(32).toString('base64url');

export const claimUrl = (origin: string, token: string) => `${origin}/claim/${token}`;

/**
 * Claims the show for `ownerId` (see claimShow) under its domain lock, so no
 * domain change the former owner started is half done when it changes hands,
 * and none starts after. Undefined when the link is spent, or the lock stays
 * busy: the link still works then, so the claim can be pressed again.
 */
export async function handOver(showId: string, token: string, ownerId: string): Promise<Show | undefined> {
  const lock = crypto.randomUUID();
  if (!(await waitForLock('domain', showId, lock, 15_000))) return undefined;
  try {
    return await claimShow(token, ownerId);
  } finally {
    await releaseLock('domain', showId, lock);
  }
}
