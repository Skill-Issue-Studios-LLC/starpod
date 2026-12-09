import { getShow, saveShow } from './db/store';
import { nextPlan } from './plan';
import type { BillingEvent } from './platform/types';

/**
 * Applies a payment event, from Stripe's webhook or the fake checkout. Safe
 * to repeat: the plan machine ignores events that no longer apply.
 */
export async function handleBillingEvent(event: BillingEvent): Promise<void> {
  const show = await getShow(event.showId);
  if (show) {
    await saveShow({ ...show, plan: nextPlan(show.plan, event.change) });
  }
}
