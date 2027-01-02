// What holds of the plan machine whatever events come, in whatever order,
// however often. fast-check makes up the events, and cuts a failure down to
// the fewest that still fail.
import { expect, test } from 'vitest';

import type { Plan } from '../src/server/model';
import { nextPlan, type PlanEvent } from '../src/server/plan';
import { changesOf } from '../src/server/platform/polar-billing';
import { fc, TIMEOUT } from './properties';

type State = Exclude<Plan['state'], 'trial'>;
type Sent = { subscriptionId: string; at: number; state: State; free: boolean; changes: PlanEvent[] };

const TRIAL: Plan = { state: 'trial' };
const after = (sent: Sent[], plan: Plan = TRIAL) => sent.flatMap((s) => s.changes).reduce(nextPlan, plan);

/** Polar's statuses, and the plan's state in each. */
const STATES = { active: 'active', trialing: 'active', past_due: 'past_due', paused: 'paused', canceled: 'canceled', unpaid: 'canceled' } as const satisfies Record<string, State>;
type Status = keyof typeof STATES;

function sentOf(subscriptionId: string, status: Status, at: number): Sent {
  const when = new Date(at).toISOString();
  const changes = changesOf({ id: subscriptionId, status, started_at: when, created_at: when, modified_at: when, trial_end: new Date(at + 1000).toISOString() });
  return { subscriptionId, at, state: STATES[status], free: status === 'trialing', changes };
}

/** One subscription's statuses, oldest first. Nothing follows its end. */
const historyOf = (subscriptionId: string) =>
  fc
    .tuple(
      fc.array(fc.constantFrom<Status>('active', 'trialing', 'past_due', 'paused'), { minLength: 1, maxLength: 5 }),
      fc.constantFrom<Status | undefined>(undefined, 'canceled', 'unpaid')
    )
    .map(([statuses, end]) => [...statuses, ...(end ? [end] : [])].map((status, at) => sentOf(subscriptionId, status, at)));

/** Every event at least once, some again, in any order. */
const deliveriesOf = (history: Sent[]) =>
  fc
    .array(fc.constantFrom(...history), { maxLength: 5 })
    .chain((again) => fc.shuffledSubarray([...history, ...again], { minLength: history.length + again.length }));

const oneSubscription = historyOf('sub_1').chain((history) => fc.record({ history: fc.constant(history), deliveries: deliveriesOf(history) }));
const threeSubscriptions = fc
  .tuple(historyOf('sub_1'), historyOf('sub_2'), historyOf('sub_3'))
  .chain((histories) => fc.record({ histories: fc.constant(histories), deliveries: deliveriesOf(histories.flat()) }));

test('a subscription’s plan is as its newest event has it, in whatever order they come', async () => {
  await fc.assert(
    fc.property(oneSubscription, ({ history, deliveries }) => {
      const plan = after(deliveries);
      const newest = history.at(-1)!;
      expect(plan).toMatchObject({ state: newest.state, subscriptionId: 'sub_1' });
      expect('freeUntil' in plan && plan.freeUntil !== undefined, 'it is free only while on trial').toBe(newest.free);
    })
  );
}, TIMEOUT);

test('of several subscriptions, the plan’s own is as its newest event has it', async () => {
  await fc.assert(
    fc.property(threeSubscriptions, ({ histories, deliveries }) => {
      const plan = after(deliveries);
      const own = histories.find(([{ subscriptionId }]) => plan.state !== 'trial' && plan.subscriptionId === subscriptionId);
      expect(plan.state).toBe(own?.at(-1)!.state);
    })
  );
}, TIMEOUT);

test('a subscription that has ended is never the plan’s again', async () => {
  await fc.assert(
    fc.property(threeSubscriptions, ({ deliveries }) => {
      const ended = new Set<string>();
      let plan: Plan = TRIAL;
      for (const sent of deliveries) {
        plan = after([sent], plan);
        if (sent.state === 'canceled') ended.add(sent.subscriptionId);
        if (plan.state !== 'trial' && plan.state !== 'canceled') expect(ended).not.toContain(plan.subscriptionId);
      }
    })
  );
}, TIMEOUT);

test('an event that comes twice in a row changes nothing the second time', async () => {
  await fc.assert(
    fc.property(threeSubscriptions, ({ deliveries }) => {
      let plan: Plan = TRIAL;
      for (const sent of deliveries) {
        plan = after([sent], plan);
        expect(after([sent], plan)).toEqual(plan);
      }
    })
  );
}, TIMEOUT);
