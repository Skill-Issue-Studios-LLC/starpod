import type { Plan } from './model';

export type PlanEvent =
  /** Paid: a new subscription, or a late payment that went through. */
  | { type: 'subscribed'; subscriptionId: string }
  | { type: 'payment_failed'; subscriptionId: string }
  /** Not billed and without access until the same subscription is resumed, which is `subscribed` again. */
  | { type: 'paused'; subscriptionId: string }
  /** The subscription ended: canceled at the end of its period, or unpaid. */
  | { type: 'ended'; subscriptionId: string };

/** Every subscription of the plan's that has ended. */
const endedOf = (plan: Plan): string[] => [
  ...(plan.ended ?? []),
  ...(plan.state === 'canceled' ? [plan.subscriptionId] : [])
];

const withEnded = (ended: string[]) => (ended.length ? { ended } : {});

/**
 * Webhooks repeat and arrive out of order, so an event that does not apply
 * leaves the plan as it is. An ended subscription never comes back, and an
 * event for a subscription other than the current one changes nothing but
 * the record of which have ended: only a new subscription makes the plan
 * active again.
 */
export function nextPlan(plan: Plan, event: PlanEvent): Plan {
  const ended = endedOf(plan);
  const current = plan.state !== 'trial' && plan.subscriptionId === event.subscriptionId;
  switch (event.type) {
    case 'subscribed':
      if (ended.includes(event.subscriptionId)) return plan;
      return { state: 'active', subscriptionId: event.subscriptionId, ...withEnded(ended) };
    case 'payment_failed':
      return plan.state === 'active' && current ? { ...plan, state: 'past_due' } : plan;
    case 'paused':
      return current && plan.state !== 'canceled' ? { ...plan, state: 'paused' } : plan;
    case 'ended': {
      if (ended.includes(event.subscriptionId)) return plan;
      if (plan.state !== 'trial' && !current) {
        return { ...plan, ended: [...(plan.ended ?? []), event.subscriptionId] };
      }
      return { state: 'canceled', subscriptionId: event.subscriptionId, ...withEnded(ended) };
    }
  }
}

/** Whether the subscription is over for good. A paused one comes back to the site as it was. */
export const hasEnded = (plan: Plan): boolean => plan.state === 'canceled';

/** Whether the show may publish to production and serve its own domain. */
export const canGoLive = (plan: Plan): boolean =>
  plan.state === 'active' || plan.state === 'past_due';
