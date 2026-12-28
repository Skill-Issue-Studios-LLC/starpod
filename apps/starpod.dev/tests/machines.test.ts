import { describe, expect, test } from 'vitest';

import { nextDeployment, previewOf, startDeployment } from '../src/server/deployment';
import { nextDomain } from '../src/server/domain';
import type { Deployment, Domain, Plan, ShowSettings } from '../src/server/model';
import { canGoLive, nextPlan, type PlanEvent } from '../src/server/plan';

const records = [{ type: 'A' as const, name: '@', value: '76.76.21.21' }];

describe('own domain', () => {
  const awaiting: Domain = { state: 'awaiting_dns', records };
  const check = (verified: boolean, misconfigured: boolean) =>
    nextDomain(awaiting, { verified, misconfigured, records });

  test('goes live only when verified and correctly configured', () => {
    expect(check(true, false)).toEqual({ state: 'live' });
    expect(check(true, true).state).toBe('awaiting_dns');
    expect(check(false, false).state).toBe('awaiting_dns');
  });

  test('a kept address stays kept while it waits', () => {
    const kept: Domain = { state: 'awaiting_dns', records, kept: true };
    expect(nextDomain(kept, { verified: false, misconfigured: true, records })).toEqual(kept);
    expect(nextDomain(kept, { verified: true, misconfigured: false, records })).toEqual({ state: 'live' });
  });

  test('keeps the latest records to show while waiting', () => {
    const cname = [{ type: 'CNAME' as const, name: 'www', value: 'cname.vercel-dns.com' }];
    expect(
      nextDomain(awaiting, { verified: false, misconfigured: true, records: cname })
    ).toEqual({ state: 'awaiting_dns', records: cname });
  });
});

describe('plan', () => {
  const subscribed = (subscriptionId: string, at = 1) => ({ type: 'subscribed' as const, subscriptionId, at });
  const unpaid = (subscriptionId: string, at = 1) => ({ type: 'payment_failed' as const, subscriptionId, at });
  const paused = (subscriptionId: string, at = 1) => ({ type: 'paused' as const, subscriptionId, at });
  const ended = (subscriptionId: string) => ({ type: 'ended' as const, subscriptionId });
  const after = (plan: Plan, ...events: PlanEvent[]) => events.reduce(nextPlan, plan);
  const trial: Plan = { state: 'trial' };

  test('trial, active, past due, recovered, ended', () => {
    let plan = after(trial, subscribed('sub_1', 1));
    expect(plan).toMatchObject({ state: 'active', subscriptionId: 'sub_1' });
    plan = after(plan, unpaid('sub_1', 2));
    expect(plan).toMatchObject({ state: 'past_due', subscriptionId: 'sub_1' });
    expect(canGoLive(plan)).toBe(true);
    plan = after(plan, subscribed('sub_1', 3));
    expect(plan.state).toBe('active');
    plan = after(plan, ended('sub_1'));
    expect(plan).toEqual({ state: 'canceled', subscriptionId: 'sub_1' });
    expect(canGoLive(plan)).toBe(false);
  });

  test('a late event for an old subscription does not undo a newer one', () => {
    const over = after({ state: 'active', subscriptionId: 'sub_1' }, ended('sub_1'));
    // A retried "active" for the subscription that already ended.
    expect(after(over, subscribed('sub_1'))).toEqual(over);
    // Subscribing again starts a new one; the old one's end arriving late leaves it be.
    const again = after(over, subscribed('sub_2'));
    expect(again).toMatchObject({ state: 'active', subscriptionId: 'sub_2', ended: ['sub_1'] });
    expect(after(again, ended('sub_1'))).toEqual(again);
  });

  test('an old subscription stays ended after a newer one replaces it', () => {
    const again = after({ state: 'active', subscriptionId: 'sub_1' }, ended('sub_1'), subscribed('sub_2'));
    // A delayed "active" for sub_1 does not take over, so sub_2's end still applies.
    expect(after(again, subscribed('sub_1'))).toEqual(again);
    expect(after(again, ended('sub_2'))).toEqual({ state: 'canceled', subscriptionId: 'sub_2', ended: ['sub_1'] });
  });

  test('an unrelated end leaves a canceled plan its own subscription', () => {
    const canceled = { state: 'canceled' as const, subscriptionId: 'sub_2' };
    const late = after(canceled, ended('sub_1'));
    expect(late).toEqual({ ...canceled, ended: ['sub_1'] });
    expect(after(late, subscribed('sub_2'))).toEqual(late);
    expect(after(late, subscribed('sub_1'))).toEqual(late);
  });

  test("another subscription's failed payment leaves the plan active", () => {
    const active = { state: 'active' as const, subscriptionId: 'sub_2' };
    expect(after(active, unpaid('sub_1'))).toEqual(active);
  });

  test('a trial cannot go live or fall past due', () => {
    expect(canGoLive(trial)).toBe(false);
    expect(after(trial, unpaid('sub_1'))).toEqual(trial);
  });

  test.each<[string, Plan]>([
    ['a trial', trial],
    ['a plan that ended', { state: 'canceled', subscriptionId: 'sub_1' }]
  ])('a subscription first heard of when it is paused is the plan of %s, until it resumes or ends', (_, before) => {
    const plan = after(before, paused('sub_2', 5));
    expect(plan).toMatchObject({ state: 'paused', subscriptionId: 'sub_2' });
    // Its activation, delivered at last.
    expect(after(plan, subscribed('sub_2', 1))).toEqual(plan);
    expect(after(plan, subscribed('sub_2', 6))).toMatchObject({ state: 'active', subscriptionId: 'sub_2' });
    expect(after(plan, ended('sub_2'))).toMatchObject({ state: 'canceled', subscriptionId: 'sub_2' });
  });

  test('a pause of one that ended, or of another than the one that pays, takes nothing offline', () => {
    const over = after(trial, subscribed('sub_1'), ended('sub_1'));
    expect(after(over, paused('sub_1', 9))).toEqual(over);
    const paying = after(over, subscribed('sub_2', 3), paused('sub_3', 4));
    expect(paying).toMatchObject({ state: 'active', subscriptionId: 'sub_2' });
    // Nor does an older copy, from when it was paid for, make that one the plan's.
    expect(after(paying, subscribed('sub_3', 2))).toEqual(paying);
    expect(after(paying, subscribed('sub_3', 5))).toMatchObject({ state: 'active', subscriptionId: 'sub_3' });
  });

  test('a plan saved before copies had an age follows the next one', () => {
    const active: Plan = { state: 'active', subscriptionId: 'sub_1' };
    expect(after(active, paused('sub_1', 5))).toMatchObject({ state: 'paused' });
    expect(after(active, paused('sub_1', 5), subscribed('sub_1', 4))).toMatchObject({ state: 'paused' });
  });
});

describe('deployment', () => {
  const building = startDeployment('d1', 'preview', new Date('2026-12-08T00:00:00Z'));

  test('building becomes ready with its url, and stays there', () => {
    const ready = nextDeployment(building, { state: 'ready', url: 'https://d1.vercel.app' });
    expect(ready).toEqual({ state: 'ready', id: 'd1', target: 'preview', url: 'https://d1.vercel.app' });
    expect(nextDeployment(ready, { state: 'error', message: 'late' })).toBe(ready);
  });

  test('building becomes error with the message', () => {
    expect(nextDeployment(building, { state: 'error', message: 'build failed' })).toEqual({
      state: 'error',
      id: 'd1',
      target: 'preview',
      message: 'build failed'
    });
  });

  test('a rebuild that fails carries on the count of failures in a row', () => {
    const publishes = { seq: 3, build: 9, settings: {} as ShowSettings, siteUrl: 'https://a.example', fingerprint: 'g:1' };
    const failing = (failedBefore?: { count: number }) =>
      nextDeployment(
        { ...startDeployment('d9', 'production', new Date('2026-12-08T00:00:00Z')), publishes: { ...publishes, failedBefore } },
        { state: 'error', message: 'm' }
      );
    expect(failing()).toMatchObject({ failed: { seq: 3, count: 1, startedAt: '2026-12-08T00:00:00.000Z' } });
    expect(failing({ count: 4 })).toMatchObject({ failed: { count: 5 } });
  });
});

describe('the preview shown on opening the settings', () => {
  const draft = { blurb: 'New' } as ShowSettings;
  const published = { blurb: 'Old' } as ShowSettings;
  const ready = (id: string, build?: number, settings = published): Deployment => ({
    state: 'ready',
    id,
    url: `https://${id}.example`,
    ...(build
      ? { target: 'production', publishes: { seq: 1, build, settings, siteUrl: 'https://a.example', fingerprint: '' } }
      : { target: 'preview' })
  });
  const shown = (...deployments: Deployment[]) => previewOf(deployments, draft)?.id;

  test('a site updated from its feed doesn’t replace the owner’s own newer preview', () => {
    expect(shown(ready('update', 2), ready('mine'), ready('publish', 1))).toBe('mine');
    expect(shown(ready('update', 2, draft), ready('mine'), ready('publish', 1))).toBe('update');
  });

  test('without one, it is the newest build, never an older site', () => {
    expect(shown(ready('update', 2), ready('publish', 1), ready('before'))).toBe('update');
    expect(shown(ready('publish', 1), ready('before'))).toBe('publish');
    expect(shown(ready('update', 2))).toBe('update');
    expect(shown()).toBeUndefined();
  });
});
