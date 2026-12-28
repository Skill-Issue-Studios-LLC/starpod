// What holds of the plan machine whatever events come, in whatever order,
// however often. fast-check makes up the events, and cuts a failure down to
// the fewest that still fail.
import { expect, test } from 'vitest';

import type { Plan } from '../src/server/model';
import { nextPlan, type PlanEvent } from '../src/server/plan';
import { fc, TIMEOUT } from './properties';

type State = Exclude<Plan['state'], 'trial'>;
type Sent = { subscriptionId: string; at: number; state: State; changes: PlanEvent[] };

const TRIAL: Plan = { state: 'trial' };
const after = (sent: Sent[], plan: Plan = TRIAL) => sent.flatMap((s) => s.changes).reduce(nextPlan, plan);

/** What a subscription in this state is read as (changesOf, in polar-billing.ts). */
function changesOf(subscriptionId: string, state: State, at: number): PlanEvent[] {
  const seen = { subscriptionId, at };
  if (state === 'canceled') return [{ type: 'ended', subscriptionId }];
  if (state === 'paused') return [{ type: 'paused', ...seen }];
  return [{ type: 'subscribed', ...seen }, ...(state === 'past_due' ? [{ type: 'payment_failed' as const, ...seen }] : [])];
}

/** One subscription's states, oldest first. Nothing follows its end. */
const historyOf = (subscriptionId: string) =>
  fc
    .tuple(fc.array(fc.constantFrom<State>('active', 'past_due', 'paused'), { minLength: 1, maxLength: 5 }), fc.boolean())
    .map(([states, ends]) =>
      [...states, ...(ends ? (['canceled'] as const) : [])].map(
        (state, at): Sent => ({ subscriptionId, at, state, changes: changesOf(subscriptionId, state, at) })
      )
    );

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
      expect(after(deliveries)).toMatchObject({ state: history.at(-1)!.state, subscriptionId: 'sub_1' });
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
