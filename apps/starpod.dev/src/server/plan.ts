import type { Plan } from './model';

/** `at`: when Polar had last changed the copy of the subscription that says so, in ms. */
export type PlanEvent =
  /** A new subscription, paid or on its free trial, or a late payment that went through. */
  | { type: 'subscribed'; subscriptionId: string; at: number; /** On a free trial, when it ends, in ms. */ freeUntil?: number }
  | { type: 'payment_failed'; subscriptionId: string; at: number }
  /** Not billed and without access until the same subscription is resumed, which is `subscribed` again. */
  | { type: 'paused'; subscriptionId: string; at: number }
  /** The subscription ended: canceled at the end of its period, or unpaid. */
  | { type: 'ended'; subscriptionId: string };

/** Every subscription of the plan's that has ended. */
export const endedOf = (plan: Plan): string[] => [
  ...(plan.ended ?? []),
  ...(plan.state === 'canceled' ? [plan.subscriptionId] : [])
];

/**
 * When Polar had changed each subscription that has not ended, current or not,
 * as saved. The plan's own counts even in a plan from before the times were saved.
 */
export const seenBy = (plan: Plan): Record<string, number> => ({
  ...(plan.state !== 'trial' && plan.state !== 'canceled' && { [plan.subscriptionId]: 0 }),
  ...(plan.state !== 'trial' && plan.seen)
});

const history = ({ checkout }: Plan, ended: string[], seen: Record<string, number>) => ({
  checkout,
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
  const { [subscriptionId]: known = -Infinity, ...others } = seenBy(plan);
  if (event.type === 'ended') {
    if (plan.state !== 'trial' && plan.subscriptionId !== subscriptionId) {
      return { ...plan, ...history(plan, [...(plan.ended ?? []), subscriptionId], others) };
    }
    return { state: 'canceled', subscriptionId, ...history(plan, ended, others) };
  }
  if (event.at < known) return plan;
  const seen = { ...others, [subscriptionId]: event.at };
  switch (event.type) {
    case 'subscribed':
      return { state: 'active', subscriptionId, freeUntil: event.freeUntil, ...history(plan, ended, seen) };
    case 'payment_failed':
      return plan.state === 'active' && plan.subscriptionId === subscriptionId
        ? { state: 'past_due', subscriptionId, ...history(plan, ended, seen) }
        : plan;
    case 'paused':
      if (plan.state !== 'trial' && plan.state !== 'canceled' && plan.subscriptionId !== subscriptionId) return { ...plan, seen };
      return { state: 'paused', subscriptionId, ...history(plan, ended, seen) };
  }
}

/**
 * Whether the owner of these shows gets Standard's free trial: only one who
 * has not had Standard. Polar's "Prevent trial abuse" also refuses one to an
 * email or card that had it under another account, or for a show since deleted.
 */
export const getsFreeTrial = (shows: { plan: Plan }[]): boolean => shows.every(({ plan }) => plan.state === 'trial');

/** Whether the show may publish to production and serve its own domain. */
export const canGoLive = (plan: Plan): boolean =>
  plan.state === 'active' || plan.state === 'past_due';
