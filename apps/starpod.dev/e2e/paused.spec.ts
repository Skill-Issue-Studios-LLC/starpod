import { readFileSync, writeFileSync } from 'node:fs';

import { expect, hydrated, signIn, test } from './fixture';

const BILLING = '.data/fake-billing.json';
type Billing = { sessions: Record<string, { event: { subscriptionId: string; changes: object[] }; successUrl: string }> };

test('a paused show is told to resume, not to buy again or delete, and comes back as it was', async ({ page, feedUrl }) => {
  test.setTimeout(120_000);
  const slug = `fixture-paused-${Date.now()}`;
  await signIn(page, `paused-${Date.now()}@example.com`);
  await hydrated(page);
  await page.getByLabel('Your show’s name or link').fill(feedUrl);
  await page.getByRole('button', { name: 'Find my show' }).click();
  await page.getByLabel('Your site’s address').fill(slug);
  await expect(page.getByText('Available.')).toBeVisible();
  await page.getByRole('button', { name: 'Create my site' }).click();
  await expect(page).toHaveURL(new RegExp(`/app/${slug}$`), { timeout: 20_000 });
  await hydrated(page);
  await expect(page.getByText('Your site is not live yet')).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Start 14-day free trial' }).click();
  await expect(page.getByText('Live', { exact: true })).toBeVisible({ timeout: 20_000 });

  /** Polar's next event for the subscription, by way of the fake checkout. */
  const deliver = async (type: 'paused' | 'subscribed') => {
    const state = JSON.parse(readFileSync(BILLING, 'utf8')) as Billing;
    const [id, session] = Object.entries(state.sessions).find(([, { successUrl }]) => successUrl.includes(`/app/${slug}?`))!;
    session.event.changes = [{ type, subscriptionId: session.event.subscriptionId, at: Date.now() }];
    writeFileSync(BILLING, JSON.stringify(state));
    await page.request.get(`/api/dev/checkout/${id}`, { maxRedirects: 0 });
    await page.goto(`/app/${slug}`);
    await hydrated(page);
  };

  await deliver('paused');
  await expect(page.locator('#plan')).toContainText('Your subscription is paused, so your site is offline.');
  await expect(page.getByText('Your site moves to it when you resume Standard.')).toBeVisible();
  await expect(page.getByText('when you start Standard')).toHaveCount(0);
  const section = page.locator('#delete');
  await expect(section).toContainText('Your subscription is paused, so it could start again. Cancel the subscription in the billing portal');
  await expect(section.getByRole('button')).toHaveCount(0);
  if (process.env.SHOTS) {
    await section.scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${process.env.SHOTS}/paused-delete.png` });
  }

  // `deleted` keeps the list from sending an owner of one show on to it.
  await page.goto('/app?deleted');
  const listed = page.getByRole('link', { name: new RegExp(slug) });
  await expect(listed).toContainText('Offline');
  await expect(listed).not.toContainText('Live');

  await deliver('subscribed');
  await expect(page.locator('#plan')).toContainText('Standard, $19 a month.');
  await expect(section).not.toContainText('paused');
  await page.goto('/app?deleted');
  await expect(listed).toContainText('Live');
});
