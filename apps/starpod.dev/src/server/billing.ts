import { changePlan, creatorOf, getShow, keepDeletedShow, renewLock, userExists } from './db/store';
import { releaseLock, waitForLock } from './lock';
import type { Plan, Show } from './model';
import { nextPlan, seenBy, type PlanEvent } from './plan';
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
 * A checkout with no owner recorded counts as the show's creator's. One for a
 * show its owner has deleted since is revoked the same way.
 */
export async function handleBillingEvent(event: BillingEvent): Promise<void> {
  const { showId, subscriptionId } = event;
  // A checkout from before owners were recorded was opened before any show
  // could change hands, so by whoever made the show.
  const ownerId = event.ownerId ?? (await creatorOf(showId));
  const owned = await changePlan(showId, (plan) => event.changes.reduce(nextPlan, plan), ownerId);
  if (owned) return keepFirst(showId, subscriptionId);
  if (ownerId === undefined) return;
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
    await revoke(showId, token, subscriptionId, `${buyer} no longer owns ${showId}`);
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
async function keepFirst(showId: string, justRead: string): Promise<void> {
  if (await firstAndSecond(showId, justRead)) {
    const token = crypto.randomUUID();
    if (!(await waitForLock('domain', showId, token, 2_000))) {
      throw new Error(`${showId} is being changed: not revoking its second subscription yet`);
    }
    try {
      for (let found = await firstAndSecond(showId, justRead); found; found = await firstAndSecond(showId, justRead)) {
        const { first, second, held, ownerId } = found;
        await revoke(showId, token, second.id, `${showId} already has ${first.id}. Refund its payment by hand in Polar`);
        // The first may be paused while one set to end with its period still pays, so all of them count.
        const left = [...held, first].flatMap((s) => s.changes);
        await apply(showId, [{ type: 'ended', subscriptionId: second.id }, ...left], ownerId);
      }
    } finally {
      await releaseLock('domain', showId, token);
    }
  }
  await takeOneThatIsLeft(showId);
}

/**
 * Ends the subscription for good, if `token` still holds the show's domain
 * lock. Renewed right before, so that a delivery that stalled past its lease
 * can't act on an owner or a subscription it read before the show changed.
 */
async function revoke(showId: string, token: string, subscriptionId: string, why: string): Promise<void> {
  if (!(await renewLock('domain', showId, token))) {
    throw new Error(`The lock of ${showId} was taken over: not revoking ${subscriptionId} yet`);
  }
  console.warn(`[billing] revoking ${subscriptionId}: ${why}`);
  await platform.billing.revokeSubscription(subscriptionId);
}

const apply = (showId: string, changes: PlanEvent[], ownerId: string) =>
  changePlan(showId, (plan) => changes.reduce(nextPlan, plan), ownerId);

/**
 * A plan that ended while another of its subscriptions has not takes that one
 * as Polar has it now: the event that ended the plan may have been read before
 * the other one changed.
 */
async function takeOneThatIsLeft(showId: string): Promise<void> {
  const show = await getShow(showId);
  if (show?.plan.state !== 'canceled' || !show.plan.seen) return;
  const others = await ownersSubscriptions(show);
  await apply(showId, others.flatMap((s) => s.changes), show.ownerId);
  const left = others.filter((s) => s.changes.some((c) => c.type !== 'ended'));
  if (left.length > 0 && (await getShow(showId))?.plan.state === 'canceled') {
    throw new Error(`Polar’s lookup is behind its events: ${showId} may still have ${left[0].id}`);
  }
}

async function ownersSubscriptions({ id, ownerId, plan }: Show): Promise<HeldSubscription[]> {
  const [held, creator = ownerId] = await Promise.all([
    platform.billing.readSubscriptions(Object.keys(seenBy(plan))),
    creatorOf(id)
  ]);
  return held.filter((s) => (s.ownerId ?? creator) === ownerId);
}

/**
 * The show's first subscription and one its owner bought after it, with all
 * it has (`held`), as Polar has them now. One that has ended, or is set to end
 * with its period, is neither: whoever cancels may subscribe again. Nor can
 * one be a second that was sold before a show had one checkout at a time.
 *
 * Any that has ended is saved as ended: an earlier try may have revoked it
 * and then failed to save that. An end is final, so a lagging lookup can't
 * be wrong about one. So even a plan's only subscription is read, unless it
 * is the one `justRead` with the event.
 */
async function firstAndSecond(
  showId: string,
  justRead: string
): Promise<{ first: HeldSubscription; second: HeldSubscription; held: HeldSubscription[]; ownerId: string } | undefined> {
  const show = await getShow(showId);
  if (!show) return undefined;
  const seen = seenBy(show.plan);
  if (Object.keys(seen).every((id) => id === justRead)) return undefined;
  const held = await ownersSubscriptions(show);
  const ends = held.flatMap((s) => s.changes.filter((c) => c.type === 'ended'));
  if (ends.length > 0) await apply(showId, ends, show.ownerId);
  const [first, ...later] = held
    .filter((s) => s.willBill)
    .sort((a, b) => a.boughtAt - b.boughtAt || (a.id < b.id ? -1 : 1));
  const second = later.find((s) => s.revocableAsSecond);
  if (!second) return undefined;
  if ([first, second].some((s) => s.changes.some((c) => c.type !== 'ended' && c.at < seen[s.id]))) {
    throw new Error(`Polar’s lookup is behind its events: not revoking ${second.id} yet`);
  }
  return { first, second, held, ownerId: show.ownerId };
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
