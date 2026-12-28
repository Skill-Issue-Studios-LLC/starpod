// Standard's checkout, one at a time for each show.
import { changePlan } from './db/store';
import type { Checkout, Show } from './model';
import { canGoLive, endedOf } from './plan';
import { platform } from './platform';

/**
 * Where to send the owner to subscribe: the checkout already open for the
 * show, or a new one if that can't be paid any more. One that is paid leads
 * back to `page`, which waits for Polar's event, until its subscription ends.
 * Null if the show changed hands or its plan started meanwhile.
 *
 * The checkout is saved with the plan. Of two requests at once both may open
 * one at Polar, but the first saved is the one they both answer with, so the
 * other's address never reaches anyone.
 */
export async function checkoutUrl(show: Show, email: string, page: string): Promise<string | null> {
  const { ownerId } = show;
  const paid = `${page}?subscribed=1`;
  const saved = show.plan.checkout?.ownerId === ownerId ? show.plan.checkout : undefined;
  if (saved) {
    const now = await platform.billing.checkoutState(saved);
    if (now.state === 'payable') return saved.url;
    if (now.state === 'paid' && !(now.subscriptionId && endedOf(show.plan).includes(now.subscriptionId))) return paid;
  }
  const opened = await platform.billing.checkoutSubscription({ showId: show.id, ownerId, email, successUrl: paid, cancelUrl: page });
  let kept: Checkout | null = null;
  await changePlan(
    show.id,
    (plan) => {
      kept = null;
      if (canGoLive(plan) || plan.state === 'paused') return plan;
      const theirs = plan.checkout?.ownerId === ownerId && plan.checkout.id !== saved?.id ? plan.checkout : undefined;
      kept = theirs ?? { ...opened, ownerId };
      return { ...plan, checkout: kept };
    },
    ownerId
  );
  return (kept as Checkout | null)?.url ?? null;
}
