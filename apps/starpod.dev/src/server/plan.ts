import type { Plan } from './model';

/** `at`: when Polar had last changed the copy of the subscription that says so, in ms. */
export type PlanEvent =
  /** Paid: a new subscription, or a late payment that went through. */
  | { type: 'subscribed'; subscriptionId: string; at: number }
  | { type: 'payment_failed'; subscriptionId: string; at: number }
  /** Not billed and without access until the same subscription is resumed, which is `subscribed` again. */
  | { type: 'paused'; subscriptionId: string; at: number }
  /** The subscription ended: canceled at the end of its period, or unpaid. */
  | { type: 'ended'; subscriptionId: string };

/** Every subscription of the plan's that has ended. */
const endedOf = (plan: Plan): string[] => [
  ...(plan.ended ?? []),
  ...(plan.state === 'canceled' ? [plan.subscriptionId] : [])
];

const history = (ended: string[], seen: Record<string, number>) => ({
  ended: ended.length ? ended : undefined,
  seen: Object.keys(seen).length ? seen : undefined
});

/**
 * Webhooks repeat and arrive out of order, and two at once may be saved in
 * either order, so an event that does not apply leaves the plan as it is.
 * An ended subscription never comes back, and an event from an older copy
 * of a subscription than the plan has seen changes nothing. A subscription
 * other than the current one becomes the plan's by being paid for, or by
 * being paused while no other pays or can resume.
 */
export function nextPlan(plan: Plan, event: PlanEvent): Plan {
  const { subscriptionId } = event;
  const ended = endedOf(plan);
  if (ended.includes(subscriptionId)) return plan;
  const { [subscriptionId]: known = -Infinity, ...others } = (plan.state !== 'trial' && plan.seen) || {};
  if (event.type === 'ended') {
    if (plan.state !== 'trial' && plan.subscriptionId !== subscriptionId) {
      return { ...plan, ...history([...(plan.ended ?? []), subscriptionId], others) };
    }
    return { state: 'canceled', subscriptionId, ...history(ended, others) };
  }
  if (event.at < known) return plan;
  const seen = { ...others, [subscriptionId]: event.at };
  switch (event.type) {
    case 'subscribed':
      return { state: 'active', subscriptionId, ...history(ended, seen) };
    case 'payment_failed':
      return plan.state === 'active' && plan.subscriptionId === subscriptionId ? { ...plan, state: 'past_due', seen } : plan;
    case 'paused':
      if (plan.state !== 'trial' && plan.state !== 'canceled' && plan.subscriptionId !== subscriptionId) return { ...plan, seen };
      return { state: 'paused', subscriptionId, ...history(ended, seen) };
  }
}

/** Whether the show may publish to production and serve its own domain. */
export const canGoLive = (plan: Plan): boolean =>
  plan.state === 'active' || plan.state === 'past_due';
