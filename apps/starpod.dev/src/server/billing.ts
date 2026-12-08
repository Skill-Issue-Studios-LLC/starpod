import { getDomain, getShow, moveDomain, saveShow } from './db/store';
import { nextDomain } from './domain';
import { nextPlan } from './plan';
import { platform } from './platform';
import type { BillingEvent } from './platform/types';

/**
 * Applies a payment event, from Stripe's webhook or the fake checkout. Safe
 * to repeat: the machines ignore events that no longer apply.
 */
export async function handleBillingEvent(event: BillingEvent): Promise<void> {
  if (event.type === 'subscription') {
    const show = await getShow(event.showId);
    if (show) {
      await saveShow({ ...show, plan: nextPlan(show.plan, event.change) });
    }
    return;
  }

  const entry = await getDomain(event.domain);
  if (!entry || entry.showId !== event.showId || entry.domain.source === 'own') {
    // Paid for a purchase that no longer exists, e.g. removed while the
    // checkout tab stayed open: nothing will be bought, so give it back.
    await platform.billing.refund(event.paymentId);
    return;
  }
  if (entry.domain.state !== 'checkout') {
    return;
  }
  // Money before purchase: buy at the price the customer paid, or refund.
  const result = await platform.registrar.buy(event.domain, 1, entry.domain.quote, event.contact);
  const { domain, effects } = nextDomain(
    entry.domain,
    result.ok
      ? { type: 'bought', orderId: result.orderId, paymentId: event.paymentId }
      : { type: 'buy_failed', reason: result.reason, paymentId: event.paymentId }
  );
  // Of two deliveries racing here, only the first to save applies its
  // effects, so the second's refused order cannot refund a bought domain.
  if (!(await moveDomain(event.domain, 'checkout', domain))) {
    return;
  }
  for (const effect of effects) {
    await platform.billing.refund(effect.paymentId);
  }
}
