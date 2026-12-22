import { changePlan, creatorOf, getShow } from './db/store';
import type { Plan } from './model';
import { nextPlan } from './plan';
import { platform } from './platform';
import type { BillingEvent } from './platform/types';
import { syncWithPlan } from './publish';

/**
 * Applies a payment event, from Polar's webhook or the fake checkout. Safe
 * to repeat: the plan machine ignores events that no longer apply. Then
 * takes the site offline or brings it back; if that fails, the hourly
 * pass does it (takeOffline, redeployIfStale).
 *
 * The plan changes only while the owner who bought the subscription still
 * holds the show. A former owner's checkout that completes after a claim
 * grants nothing: their subscription is revoked at once, so it never
 * renews, and its events may only end what the plan already has. The first
 * payment was taken by then: the log names it, to refund by hand in Polar.
 * A checkout with no owner recorded counts as the show's creator's.
 */
export async function handleBillingEvent(event: BillingEvent): Promise<void> {
  const { showId, subscriptionId } = event;
  // A checkout from before owners were recorded was opened before any show
  // could change hands, so by whoever made the show.
  const ownerId = event.ownerId ?? (await creatorOf(showId));
  const owned = await changePlan(showId, (plan) => event.changes.reduce(nextPlan, plan), ownerId);
  // A show that isn't here at all (another environment's, on the same Polar
  // organization) is not ours to revoke.
  if (!owned && ownerId !== undefined && (await getShow(showId))) {
    await changePlan(showId, (plan) => endsOnly(plan, event));
    const live = !event.changes.some((c) => c.type === 'ended' && c.subscriptionId === subscriptionId);
    if (live) {
      console.warn(`[billing] revoking ${subscriptionId}: ${ownerId} no longer owns ${showId}`);
      await platform.billing.revokeSubscription(subscriptionId);
    }
  }
  try {
    await syncWithPlan(showId);
  } catch (error) {
    console.error(`[billing] could not bring ${showId}'s site in line with its plan`, error);
  }
}

/** A former owner's event: it ends subscriptions the plan holds, and grants nothing. */
const endsOnly = (plan: Plan, event: BillingEvent): Plan =>
  plan.state === 'trial' ? plan : event.changes.filter((c) => c.type === 'ended').reduce(nextPlan, plan);
