import { changePlan, creatorOf, getShow } from './db/store';
import { releaseLock, waitForLock } from './lock';
import type { Plan } from './model';
import { nextPlan, seenBy } from './plan';
import { platform } from './platform';
import type { BillingEvent, HeldSubscription } from './platform/types';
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
 * A checkout with no owner recorded counts as the show's creator's.
 *
 * The owner's own second subscription is revoked and logged the same way
 * (keepFirst).
 */
export async function handleBillingEvent(event: BillingEvent): Promise<void> {
  const { showId, subscriptionId } = event;
  // A checkout from before owners were recorded was opened before any show
  // could change hands, so by whoever made the show.
  const ownerId = event.ownerId ?? (await creatorOf(showId));
  const owned = await changePlan(showId, (plan) => event.changes.reduce(nextPlan, plan), ownerId);
  if (owned) return keepFirst(showId);
  if (ownerId === undefined) return;
  // A show that isn't here at all (another environment's, on the same Polar
  // organization) is not ours to revoke.
  const held = await getShow(showId);
  if (!held) return;
  // The delivery may have found the current owner's own subscription: it stays the plan.
  // The former owner's never becomes it, live or paused: it is revoked below.
  const changes = event.changes.filter((c) => c.type === 'ended' || c.subscriptionId !== subscriptionId);
  const theirs =
    event.boughtBy === held.ownerId && (await changePlan(showId, (plan) => changes.reduce(nextPlan, plan), held.ownerId));
  if (!theirs) await changePlan(showId, (plan) => endsOnly(plan, event));
  const live = !event.changes.some((c) => c.type === 'ended' && c.subscriptionId === subscriptionId);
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
 * Leaves the show with the first subscription its owner bought, and revokes
 * any later one. Every delivery saves its subscription in the plan before it
 * gets here, so of two at once, the later to look sees both. Which came first
 * never changes, so no two deliveries can revoke one each.
 *
 * Polar can't undo a revocation, so each one follows a new reading under the
 * show's domain lock, and anything in doubt throws, for Polar to send the
 * event again.
 */
async function keepFirst(showId: string): Promise<void> {
  if (!(await secondOf(showId))) return;
  const token = crypto.randomUUID();
  if (!(await waitForLock('domain', showId, token, 2_000))) {
    throw new Error(`${showId} is being changed: not revoking its second subscription yet`);
  }
  try {
    for (let found = await secondOf(showId); found; found = await secondOf(showId)) {
      const { first, second, ownerId } = found;
      console.warn(`[billing] revoking ${second.id}: ${showId} already has ${first.id}. Refund its payment by hand in Polar`);
      await platform.billing.revokeSubscription(second.id);
      const changes = [{ type: 'ended' as const, subscriptionId: second.id }, ...first.changes];
      await changePlan(showId, (plan) => changes.reduce(nextPlan, plan), ownerId);
    }
  } finally {
    await releaseLock('domain', showId, token);
  }
}

/**
 * The show's first subscription and one its owner bought after it, as Polar
 * has them now. One that has ended, or is set to end with its period, is
 * neither: whoever cancels may subscribe again. Nor can one be a second that
 * was sold before a show had one checkout at a time.
 */
async function secondOf(
  showId: string
): Promise<{ first: HeldSubscription; second: HeldSubscription; ownerId: string } | undefined> {
  const show = await getShow(showId);
  const seen = show ? seenBy(show.plan) : {};
  if (!show || Object.keys(seen).length < 2) return undefined;
  const { ownerId } = show;
  const [held, creator = ownerId] = await Promise.all([
    platform.billing.readSubscriptions(Object.keys(seen)),
    creatorOf(showId)
  ]);
  if (held.some((s) => s.changes.some((c) => c.type !== 'ended' && c.at < seen[s.id]))) {
    throw new Error(`Polar’s lookup of ${showId}’s subscriptions is behind its events`);
  }
  const [first, ...later] = held
    .filter((s) => s.goesOn && (s.ownerId ?? creator) === ownerId)
    .sort((a, b) => a.boughtAt - b.boughtAt || (a.id < b.id ? -1 : 1));
  const second = later.find((s) => s.onlyOne);
  return second && { first, second, ownerId };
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
  return ended.length ? { ...plan, ended } : plan;
}
