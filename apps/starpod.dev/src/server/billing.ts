import { changePlan } from './db/store';
import { nextPlan } from './plan';
import type { BillingEvent } from './platform/types';
import { syncWithPlan } from './publish';

/**
 * Applies a payment event, from Polar's webhook or the fake checkout. Safe
 * to repeat: the plan machine ignores events that no longer apply. Then
 * takes the site offline or brings it back; if that fails, the hourly
 * pass does it (takeOffline, redeployIfStale).
 */
export async function handleBillingEvent(event: BillingEvent): Promise<void> {
  await changePlan(event.showId, (plan) => event.changes.reduce(nextPlan, plan));
  try {
    await syncWithPlan(event.showId);
  } catch (error) {
    console.error(`[billing] could not bring ${event.showId}'s site in line with its plan`, error);
  }
}
