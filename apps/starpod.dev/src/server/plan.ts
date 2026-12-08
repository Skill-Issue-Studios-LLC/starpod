import type { Plan } from './model';

export type PlanEvent =
  | { type: 'subscribed'; stripeSubscriptionId: string }
  | { type: 'payment_failed' }
  | { type: 'payment_recovered' }
  | { type: 'canceled' };

/** Webhooks repeat and arrive out of order, so an event that does not apply leaves the plan as it is. */
export function nextPlan(plan: Plan, event: PlanEvent): Plan {
  switch (event.type) {
    case 'subscribed':
      return { state: 'active', stripeSubscriptionId: event.stripeSubscriptionId };
    case 'payment_failed':
      return plan.state === 'active'
        ? { state: 'past_due', stripeSubscriptionId: plan.stripeSubscriptionId }
        : plan;
    case 'payment_recovered':
      return plan.state === 'past_due'
        ? { state: 'active', stripeSubscriptionId: plan.stripeSubscriptionId }
        : plan;
    case 'canceled':
      return { state: 'canceled' };
  }
}

/** Whether the show may publish to production and serve its own domain. */
export const canGoLive = (plan: Plan): boolean =>
  plan.state === 'active' || plan.state === 'past_due';
