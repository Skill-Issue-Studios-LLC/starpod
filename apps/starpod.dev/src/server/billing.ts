import { changePlan, creatorOf, getShow, keepDeletedShow, userExists } from './db/store';
import { releaseLock, waitForLock } from './lock';
import type { Plan } from './model';
import { nextPlan } from './plan';
import { platform } from './platform';
import type { BillingEvent } from './platform/types';
import { syncWithPlan } from './publish';

/**
 * Applies a payment event, from Polar's webhook or the fake checkout. Safe
 * to repeat: the plan machine ignores events that no longer apply. The
 * site follows with syncAfterBilling.
 *
 * The plan changes only while the owner who bought the subscription still
 * holds the show. A former owner's checkout that completes after a claim
 * grants nothing: their subscription is revoked at once, so it never
 * renews, and its events may only end what the plan already has, unless
 * Polar read the current owner's own subscription as the show's. The first
 * payment was taken by then: the log names it, to refund by hand in Polar.
 * A checkout with no owner recorded counts as the show's creator's. One for a
 * show its owner has deleted since is revoked the same way.
 */
export async function handleBillingEvent(event: BillingEvent): Promise<void> {
  const { showId, subscriptionId } = event;
  // A checkout from before owners were recorded was opened before any show
  // could change hands, so by whoever made the show.
  const ownerId = event.ownerId ?? (await creatorOf(showId));
  const owned = await changePlan(showId, (plan) => event.changes.reduce(nextPlan, plan), ownerId);
  if (owned || ownerId === undefined) return;
  const live = !event.changes.some((c) => c.type === 'ended' && c.subscriptionId === subscriptionId);
  const held = await getShow(showId);
  if (!held) {
    // A buyer who is ours and a show that isn't here: it was deleted with the
    // checkout open. With neither here, it is another environment's, on the
    // same Polar organization, and not ours to revoke.
    if (live && (await userExists(ownerId))) {
      console.warn(`[billing] revoking ${subscriptionId}: ${ownerId} deleted ${showId}`);
      try {
        await platform.billing.revokeSubscription(subscriptionId);
      } catch (error) {
        // While the show's row is there, the hourly pass revokes it (endSubscriptions), so the row stays for that.
        // Polar isn't told of the failure then: ten events in a row that fail turn the webhook off for every show.
        // With the row gone, only Polar can bring the subscription up again.
        if (!(await keepDeletedShow(showId))) throw error;
        console.error(`[billing] could not revoke ${subscriptionId}; the hourly pass will`, error);
      }
    }
    return;
  }
  // The delivery may have found the current owner's own subscription: it stays the plan.
  // The former owner's never becomes it, live or paused: it is revoked below.
  const changes = event.changes.filter((c) => c.type === 'ended' || c.subscriptionId !== subscriptionId);
  const theirs =
    event.boughtBy === held.ownerId && (await changePlan(showId, (plan) => changes.reduce(nextPlan, plan), held.ownerId));
  if (!theirs) await changePlan(showId, (plan) => endsOnly(plan, event));
  // Handed back to its buyer meanwhile: the event is about the show's own subscription after all.
  if (live && !(await revokeUnlessHeld(showId, ownerId, subscriptionId))) await handleBillingEvent(event);
}

/**
 * Revokes `buyer`'s subscription for a show that is no longer theirs, and says
 * whether it did: not if they hold it again. Polar can't undo a revocation, and
 * a show changes hands only under its domain lock (handOver), so this holds
 * that lock from its last look at the owner until Polar has answered. If the
 * lock stays busy it throws, and Polar sends the event again.
 */
async function revokeUnlessHeld(showId: string, buyer: string, subscriptionId: string): Promise<boolean> {
  const token = crypto.randomUUID();
  if (!(await waitForLock('domain', showId, token, 2_000))) {
    throw new Error(`${showId} may be changing hands: not revoking ${subscriptionId} yet`);
  }
  try {
    if ((await getShow(showId))?.ownerId === buyer) return false;
    console.warn(`[billing] revoking ${subscriptionId}: ${buyer} no longer owns ${showId}`);
    await platform.billing.revokeSubscription(subscriptionId);
    return true;
  } finally {
    await releaseLock('domain', showId, token);
  }
}

/**
 * Takes the site offline or brings it back, as the saved plan now has it. It
 * may send a whole build, which takes longer than Polar waits for an answer.
 * Never throws: if it fails, the hourly pass does it (takeOffline,
 * redeployIfStale).
 */
export async function syncAfterBilling(showId: string): Promise<void> {
  try {
    await syncWithPlan(showId);
  } catch (error) {
    console.error(`[billing] could not bring ${showId}'s site in line with its plan`, error);
  }
}

/**
 * A former owner's event: it ends subscriptions the plan holds, and grants
 * nothing. A trial only records which ended, so a late event can't make one the plan.
 */
function endsOnly(plan: Plan, event: BillingEvent): Plan {
  const ends = event.changes.filter((c) => c.type === 'ended');
  if (plan.state !== 'trial') return ends.reduce(nextPlan, plan);
  const ended = [...new Set([...(plan.ended ?? []), ...ends.map((c) => c.subscriptionId)])];
  return ended.length ? { state: 'trial', ended } : plan;
}
