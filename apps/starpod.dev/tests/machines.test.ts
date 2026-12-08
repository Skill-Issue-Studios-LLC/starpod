import { describe, expect, test } from 'vitest';

import { nextDeployment, startDeployment } from '../src/server/deployment';
import { domainCheckout, nextDomain, ownDomain } from '../src/server/domain';
import { usd, type Domain } from '../src/server/model';
import { canGoLive, nextPlan } from '../src/server/plan';

const records = [{ type: 'A' as const, name: '@', value: '76.76.21.21' }];

describe('domain purchase', () => {
  const checkout = domainCheckout(usd(11.25), 'cs_1');

  test('paid, registered, live', () => {
    const registering = nextDomain(checkout, { type: 'bought', orderId: 'o1', paymentId: 'pi_1' });
    expect(registering).toEqual({
      domain: { source: 'purchase', state: 'registering', orderId: 'o1', paymentId: 'pi_1' },
      effects: []
    });
    expect(nextDomain(registering.domain, { type: 'order_completed', renewsAt: '2027-12-08' })).toEqual({
      domain: { source: 'purchase', state: 'live', renewsAt: '2027-12-08' },
      effects: []
    });
  });

  test('a price mismatch fails the domain and refunds the payment', () => {
    expect(nextDomain(checkout, { type: 'buy_failed', reason: 'price_mismatch', paymentId: 'pi_1' })).toEqual({
      domain: { source: 'purchase', state: 'failed', reason: 'price_mismatch' },
      effects: [{ type: 'refund', paymentId: 'pi_1' }]
    });
  });

  test('an order that fails after payment refunds it', () => {
    const { domain } = nextDomain(checkout, { type: 'bought', orderId: 'o1', paymentId: 'pi_1' });
    expect(nextDomain(domain, { type: 'order_failed', reason: 'invalid-contact' }).effects).toEqual([
      { type: 'refund', paymentId: 'pi_1' }
    ]);
  });

  test('a repeated payment webhook neither buys nor refunds twice', () => {
    const { domain } = nextDomain(checkout, { type: 'bought', orderId: 'o1', paymentId: 'pi_1' });
    expect(nextDomain(domain, { type: 'bought', orderId: 'o2', paymentId: 'pi_1' }).domain).toBe(domain);
    expect(nextDomain(domain, { type: 'buy_failed', reason: 'x', paymentId: 'pi_1' }).effects).toEqual([]);
  });
});

describe('own domain', () => {
  const awaiting: Domain = ownDomain(records);
  const check = (verified: boolean, misconfigured: boolean) =>
    nextDomain(awaiting, { type: 'dns_checked', status: { verified, misconfigured, records } }).domain;

  test('goes live only when verified and correctly configured', () => {
    expect(check(true, false)).toEqual({ source: 'own', state: 'live' });
    expect(check(true, true).state).toBe('awaiting_dns');
    expect(check(false, false).state).toBe('awaiting_dns');
  });

  test('keeps the latest records to show while waiting', () => {
    const cname = [{ type: 'CNAME' as const, name: 'www', value: 'cname.vercel-dns.com' }];
    expect(
      nextDomain(awaiting, { type: 'dns_checked', status: { verified: false, misconfigured: true, records: cname } }).domain
    ).toEqual(ownDomain(cname));
  });
});

describe('plan', () => {
  test('trial, active, past due, recovered, canceled', () => {
    let plan = nextPlan({ state: 'trial' }, { type: 'subscribed', stripeSubscriptionId: 'sub_1' });
    expect(plan).toEqual({ state: 'active', stripeSubscriptionId: 'sub_1' });
    plan = nextPlan(plan, { type: 'payment_failed' });
    expect(plan).toEqual({ state: 'past_due', stripeSubscriptionId: 'sub_1' });
    expect(canGoLive(plan)).toBe(true);
    plan = nextPlan(plan, { type: 'payment_recovered' });
    expect(plan.state).toBe('active');
    plan = nextPlan(plan, { type: 'canceled' });
    expect(plan).toEqual({ state: 'canceled' });
    expect(canGoLive(plan)).toBe(false);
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
