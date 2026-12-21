import { expect, test } from '@playwright/test';

import { cleanUp } from './cleanup';
import { BUILD_MS, createShow, hydrated, payWithTestCard, polar, signIn, storedPlan, tag } from './helpers';

// (d) A show changes hands through its claim link while its builder has a
// Polar checkout open. Paid after the claim, that checkout grants nothing and
// is revoked at Polar. The host then subscribes, typing the builder's email at
// checkout: Polar puts the subscription on the builder's customer, unverified,
// so Manage billing must not open that customer's portal. That it does open
// for the show's own customer is in go-live.spec.ts.
//
// The host's tag starts with the builder's, so this sweeps both.
test.afterAll(() => cleanUp({ prefix: tag('claim') }));

test('a claimed show keeps its billing apart from its builder’s', async ({ page: builder, browser, baseURL }) => {
  test.setTimeout(BUILD_MS);
  const { slug, email: builderEmail } = await createShow(builder, 'claim');
  const { id: showId } = await storedPlan(slug);
  const plan = builder.locator('#plan');
  await plan.getByRole('button', { name: 'Create link' }).click();
  const link = plan.getByRole('textbox', { name: 'Claim link' });
  await expect(link).toHaveValue(/\/claim\/[\w-]{43}$/);
  const claimUrl = await link.inputValue();

  // The builder opens checkout, and leaves it there.
  await builder.getByRole('button', { name: 'Start Standard — $19/mo' }).click();
  await expect(builder).toHaveURL(/sandbox\.polar\.sh\/checkout\//, { timeout: 60_000 });

  const context = await browser.newContext({ baseURL });
  const host = await context.newPage();
  await signIn(host, 'claimhost');
  await host.goto(claimUrl);
  await host.getByRole('button', { name: 'Claim this site' }).click();
  await expect(host).toHaveURL(new RegExp(`/app/${slug}$`), { timeout: 60_000 });
  await hydrated(host);

  // Paid too late: revoked at Polar, and the show is still a trial.
  await payWithTestCard(builder);
  const subscriptions = async () =>
    (await polar().subscriptions.list({ metadata: { showId }, limit: 10 })).items;
  await expect
    .poll(async () => (await subscriptions()).map((s) => s.status), { timeout: 2 * 60_000, intervals: [3_000] })
    .toEqual(['canceled']);
  const [late] = await subscriptions();
  expect(late.customer.email).toBe(builderEmail);
  expect((await storedPlan(slug)).state).toBe('trial');

  // The host pays with the builder's email.
  await host.getByRole('button', { name: 'Start Standard — $19/mo' }).click();
  await payWithTestCard(host, { email: builderEmail });
  await expect
    .poll(async () => (await storedPlan(slug)).state, { timeout: 2 * 60_000, intervals: [3_000] })
    .toBe('active');
  const { subscriptionId } = await storedPlan(slug);
  expect(subscriptionId).not.toBe(late.id);
  // Polar attached it to the builder's customer: the case the check is for.
  expect((await polar().subscriptions.get(subscriptionId!)).customer_id).toBe(late.customer_id);

  const billing = await host.request.get(`/api/shows/${showId}/billing`, { maxRedirects: 0 });
  expect(billing.status()).toBe(403);
  expect(await billing.text()).toContain('paid for with a different email address');
  await context.close();
});
