import { describe, expect, test } from 'vitest';

import { nextDeployment, startDeployment } from '../src/server/deployment';
import { nextDomain, ownDomain } from '../src/server/domain';
import type { Domain } from '../src/server/model';
import { canGoLive, nextPlan } from '../src/server/plan';

const records = [{ type: 'A' as const, name: '@', value: '76.76.21.21' }];

describe('own domain', () => {
  const awaiting: Domain = ownDomain(records);
  const check = (verified: boolean, misconfigured: boolean) =>
    nextDomain(awaiting, { verified, misconfigured, records });

  test('goes live only when verified and correctly configured', () => {
    expect(check(true, false)).toEqual({ state: 'live' });
    expect(check(true, true).state).toBe('awaiting_dns');
    expect(check(false, false).state).toBe('awaiting_dns');
  });

  test('keeps the latest records to show while waiting', () => {
    const cname = [{ type: 'CNAME' as const, name: 'www', value: 'cname.vercel-dns.com' }];
    expect(
      nextDomain(awaiting, { verified: false, misconfigured: true, records: cname })
    ).toEqual(ownDomain(cname));
  });
});

describe('plan', () => {
  test('trial, active, past due, recovered, ended', () => {
    let plan = nextPlan({ state: 'trial' }, { type: 'subscribed', subscriptionId: 'sub_1' });
    expect(plan).toEqual({ state: 'active', subscriptionId: 'sub_1' });
    plan = nextPlan(plan, { type: 'payment_failed' });
    expect(plan).toEqual({ state: 'past_due', subscriptionId: 'sub_1' });
    expect(canGoLive(plan)).toBe(true);
    plan = nextPlan(plan, { type: 'subscribed', subscriptionId: 'sub_1' });
    expect(plan.state).toBe('active');
    plan = nextPlan(plan, { type: 'ended', subscriptionId: 'sub_1' });
    expect(plan).toEqual({ state: 'canceled', subscriptionId: 'sub_1' });
    expect(canGoLive(plan)).toBe(false);
  });

  test('a late event for an old subscription does not undo a newer one', () => {
    const ended = nextPlan({ state: 'active', subscriptionId: 'sub_1' }, { type: 'ended', subscriptionId: 'sub_1' });
    // A retried "active" for the subscription that already ended.
    expect(nextPlan(ended, { type: 'subscribed', subscriptionId: 'sub_1' })).toEqual(ended);
    // Subscribing again starts a new one; the old one's end arriving late leaves it be.
    const again = nextPlan(ended, { type: 'subscribed', subscriptionId: 'sub_2' });
    expect(again).toEqual({ state: 'active', subscriptionId: 'sub_2' });
    expect(nextPlan(again, { type: 'ended', subscriptionId: 'sub_1' })).toEqual(again);
  });

  test('a trial cannot go live or fall past due', () => {
    expect(canGoLive({ state: 'trial' })).toBe(false);
    expect(nextPlan({ state: 'trial' }, { type: 'payment_failed' })).toEqual({ state: 'trial' });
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
});
