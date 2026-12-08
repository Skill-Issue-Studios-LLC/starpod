import { expect, test } from '@playwright/test';
import type Stripe from 'stripe';

import { cleanUp } from './cleanup';
import { createShow, seedActivePlan, storedPlan, stripe, tag } from './helpers';

// (d) A subscription on a Stripe test clock, driven through renewal: the
// renewal charge fails (past_due), the open invoice is paid with a good
// card (active), then it is canceled. Each step reaches our stored Plan only
// through Stripe's webhook, forwarded by `stripe listen`.
//
// It starts from a subscription made in the API, not Checkout (a test clock
// has to be on the customer from the start), so the plan is seeded active
// with it; the go-live spec covers subscribing through Checkout.
test.afterAll(() => cleanUp({ prefix: tag('lifecycle') }));

const DAY = 24 * 60 * 60;

test('renewal failure, recovery and cancel move the stored plan', async ({ page }) => {
  test.setTimeout(20 * 60_000);
  const { email, slug } = await createShow(page, 'lifecycle');
  const { id: showId } = await storedPlan(slug);
  const s = stripe();

  const now = Math.floor(Date.now() / 1000);
  const clock = await s.testHelpers.testClocks.create({ frozen_time: now, name: tag('lifecycle') });
  const product = await s.products.create({ name: `Starpod Standard (${tag('lifecycle')})` });
  try {
    const customer = await s.customers.create({ email, test_clock: clock.id });
    const useCard = async (token: string) => {
      const card = await s.paymentMethods.attach(token, { customer: customer.id });
      await s.customers.update(customer.id, { invoice_settings: { default_payment_method: card.id } });
      return card.id;
    };
    await useCard('pm_card_visa');
    const subscription = await s.subscriptions.create({
      customer: customer.id,
      metadata: { showId },
      items: [
        {
          price_data: {
            currency: 'usd',
            product: product.id,
            unit_amount: 1900,
            recurring: { interval: 'month' }
          }
        }
      ]
    });
    expect(subscription.status).toBe('active');
    await seedActivePlan(slug, subscription.id);

    const advance = async (to: number) => {
      await s.testHelpers.testClocks.advance(clock.id, { frozen_time: to });
      await expect
        .poll(async () => (await s.testHelpers.testClocks.retrieve(clock.id)).status, { timeout: 5 * 60_000, intervals: [5_000] })
        .toBe('ready');
    };
    const planOf = () => storedPlan(slug);

    // The renewal charge is declined.
    await useCard('pm_card_chargeCustomerFail');
    await advance(now + 32 * DAY);
    expect((await s.subscriptions.retrieve(subscription.id)).status).toBe('past_due');
    await expect.poll(async () => (await planOf()).state, { timeout: 2 * 60_000 }).toBe('past_due');
    expect((await planOf()).stripeSubscriptionId).toBe(subscription.id);

    // A good card pays the open invoice.
    const good = await useCard('pm_card_visa');
    const open: Stripe.Invoice[] = (await s.invoices.list({ subscription: subscription.id, status: 'open' })).data;
    expect(open).toHaveLength(1);
    await s.invoices.pay(open[0].id!, { payment_method: good });
    expect((await s.subscriptions.retrieve(subscription.id)).status).toBe('active');
    await expect.poll(async () => (await planOf()).state, { timeout: 2 * 60_000 }).toBe('active');

    await s.subscriptions.cancel(subscription.id);
    await expect.poll(async () => (await planOf()).state, { timeout: 2 * 60_000 }).toBe('canceled');
  } finally {
    // Deleting the clock deletes its customer and subscription.
    await s.testHelpers.testClocks.del(clock.id);
    await s.products.update(product.id, { active: false });
  }
});
