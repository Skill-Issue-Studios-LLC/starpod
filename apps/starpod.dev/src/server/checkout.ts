import { handleBillingEvent } from './billing';
import { FREE_DAYS } from '../lib/product';
import { changePlan, getShow, showsOf } from './db/store';
import type { Plan, Show } from './model';
import { canGoLive, endedOf, getsFreeTrial } from './plan';
import { platform } from './platform';

const subscribed = (plan: Plan) => canGoLive(plan) || plan.state === 'paused';

/**
 * Where to send the owner to subscribe: the checkout already open for the
 * show, or a new one if that can't be paid any more. For one that is paid,
 * its subscription is read from Polar and saved, in case its event is late or
 * lost: `page` then publishes. Until Polar has it, `page` waits for the event.
 * Once it has ended, the owner may buy another. Null if the show changed
 * hands, or its plan is paused or started meanwhile.
 *
 * The checkout is saved with the plan. Of two requests at once both may open
 * one at Polar, but the first saved is the one they both answer with, so the
 * other's address never reaches anyone.
 */
export async function checkoutUrl(show: Show, email: string, page: string): Promise<string | null> {
  const { ownerId } = show;
  const mine = (plan: Plan) => (plan.checkout?.ownerId === ownerId ? plan.checkout : undefined);
  const paid = `${page}?subscribed=1`;
  const saved = mine(show.plan);
  if (saved) {
    const state = await platform.billing.checkoutState(saved);
    if (state === 'payable') return saved.url;
    const bought = await platform.billing.boughtWith(show.id, saved);
    if (bought) await handleBillingEvent(bought);
    const now = await getShow(show.id);
    if (now?.ownerId !== ownerId) return null;
    if (subscribed(now.plan)) return canGoLive(now.plan) ? paid : null;
    const ended = bought && endedOf(now.plan).includes(bought.subscriptionId);
    if (state === 'taken' && !ended) return paid;
  }
  const freeDays = getsFreeTrial(await showsOf(ownerId)) ? FREE_DAYS : undefined;
  const opened = await platform.billing.checkoutSubscription({ showId: show.id, ownerId, email, successUrl: paid, cancelUrl: page, freeDays });
  await changePlan(
    show.id,
    (plan) => (subscribed(plan) || mine(plan)?.id !== saved?.id ? plan : { ...plan, checkout: { ...opened, ownerId } }),
    ownerId
  );
  const now = await getShow(show.id);
  return now && !subscribed(now.plan) ? (mine(now.plan)?.url ?? null) : null;
}
