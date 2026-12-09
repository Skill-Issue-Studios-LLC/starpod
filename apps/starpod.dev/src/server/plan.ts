import type { Plan } from './model';

export type PlanEvent =
  /** Paid: a new subscription, or a late payment that went through. */
  | { type: 'subscribed'; subscriptionId: string }
  | { type: 'payment_failed' }
  /** The subscription ended: canceled at the end of its period, or unpaid. */
  | { type: 'ended'; subscriptionId: string };

/**
 * Webhooks repeat and arrive out of order, so an event that does not apply
 * leaves the plan as it is. An ended subscription never comes back: only a
 * new one makes the plan active again.
 */
export function nextPlan(plan: Plan, event: PlanEvent): Plan {
  switch (event.type) {
    case 'subscribed':
      return plan.state === 'canceled' && plan.subscriptionId === event.subscriptionId
        ? plan
        : { state: 'active', subscriptionId: event.subscriptionId };
    case 'payment_failed':
      return plan.state === 'active' ? { state: 'past_due', subscriptionId: plan.subscriptionId } : plan;
    case 'ended':
      return (plan.state === 'active' || plan.state === 'past_due') &&
        plan.subscriptionId !== event.subscriptionId
        ? plan
        : { state: 'canceled', subscriptionId: event.subscriptionId };
  }
}

/** Whether the show may publish to production and serve its own domain. */
export const canGoLive = (plan: Plan): boolean =>
  plan.state === 'active' || plan.state === 'past_due';
