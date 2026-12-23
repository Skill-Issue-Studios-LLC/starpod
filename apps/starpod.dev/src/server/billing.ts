import { changePlan, creatorOf, getShow, userExists } from './db/store';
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
  if (!owned && ownerId !== undefined) {
    const held = await getShow(showId);
    if (held) {
      // The delivery may have found the current owner's own subscription live: it stays the plan.
      // The former owner's never becomes it, not even paused: it is revoked below.
      const changes = event.changes.filter((c) => c.type !== 'paused');
      const theirs =
        event.boughtBy === held.ownerId && (await changePlan(showId, (plan) => changes.reduce(nextPlan, plan), held.ownerId));
      if (!theirs) await changePlan(showId, (plan) => endsOnly(plan, event));
    }
    const live = !event.changes.some((c) => c.type === 'ended' && c.subscriptionId === subscriptionId);
    // A buyer who is ours and a show that isn't here: it was deleted with the
    // checkout open. With neither here, it is another environment's, on the
    // same Polar organization, and not ours to revoke.
    if (live && (held || (await userExists(ownerId)))) {
      console.warn(`[billing] revoking ${subscriptionId}: ${ownerId} ${held ? 'no longer owns' : 'deleted'} ${showId}`);
      await platform.billing.revokeSubscription(subscriptionId);
    }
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
