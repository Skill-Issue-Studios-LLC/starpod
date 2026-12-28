import { readFileSync, writeFileSync } from 'node:fs';

import type { Page } from '@playwright/test';

import { expect, hydrated, signIn, test } from './fixture';

const BILLING = '.data/fake-billing.json';
type Session = { event: { showId: string; subscriptionId: string; changes: object[] }; successUrl: string; paidAt?: number };
type Billing = { sessions: Record<string, Session>; revoked?: string[] };
const billing = () => JSON.parse(readFileSync(BILLING, 'utf8')) as Billing;

const START = 'Start Standard — $19/mo';

async function newShow(page: Page, feedUrl: string, slug: string) {
  await signIn(page, `${slug}@example.com`);
  await hydrated(page);
  await page.getByLabel('Paste your podcast’s RSS feed').fill(feedUrl);
  await page.getByRole('button', { name: 'Find my show' }).click();
  await page.getByLabel('Your site’s address').fill(slug);
  await expect(page.getByText('Available.')).toBeVisible();
  await page.getByRole('button', { name: 'Create my site' }).click();
  await expect(page).toHaveURL(new RegExp(`/app/${slug}$`), { timeout: 20_000 });
  await hydrated(page);
}

/** Presses Start Standard, and says where it leads. The test stops the tab from going there. */
const press = async (tab: Page) => {
  const button = tab.getByRole('button', { name: START });
  await expect(button).toBeVisible({ timeout: 15_000 });
  const stopped = tab.waitForEvent('requestfailed', (request) => request.url().includes('/api/dev/checkout/'));
  await button.click();
  return new URL((await stopped).url()).pathname;
};

test('two tabs lead to one checkout, and a second payment is canceled', async ({ page, context, feedUrl }) => {
  test.setTimeout(120_000);
  const slug = `fixture-one-${Date.now()}`;
  await newShow(page, feedUrl, slug);
  const other = await context.newPage();
  await other.goto(`/app/${slug}`);
  await hydrated(other);

  // Hold both tabs at the checkout's door: the fake one pays as soon as it opens.
  await context.route('**/api/dev/checkout/**', (route) => route.abort());
  const [checkout, same] = await Promise.all([press(page), press(other)]);
  expect(same).toBe(checkout);
  await context.unroute('**/api/dev/checkout/**');

  await page.goto(checkout);
  await expect(page.getByText('You’re on Standard. Thank you.')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#plan')).toContainText('Standard, $19 a month.');

  // Another checkout for the show, as if one had been open all along.
  const state = billing();
  const paid = state.sessions[checkout.split('/').pop()!];
  const second = { ...paid.event, subscriptionId: `sub_fake_second_${slug}`, changes: [{ type: 'subscribed', subscriptionId: `sub_fake_second_${slug}`, at: Date.now() }] };
  state.sessions[`cs_fake_second_${slug}`] = { ...paid, event: second, paidAt: undefined } as Session;
  writeFileSync(BILLING, JSON.stringify(state));
  await other.goto(`/api/dev/checkout/cs_fake_second_${slug}`);
  await expect(other.locator('#plan')).toContainText('Standard, $19 a month.');
  expect(billing().revoked).toContain(`sub_fake_second_${slug}`);
  expect(billing().revoked).not.toContain(paid.event.subscriptionId);
});

test('a payment whose event is lost is found by pressing again, and Standard can be bought again once it ends', async ({ page, context, feedUrl }) => {
  test.setTimeout(120_000);
  const slug = `fixture-again-${Date.now()}`;
  await newShow(page, feedUrl, slug);

  await context.route('**/api/dev/checkout/**', (route) => route.abort());
  const first = (await press(page)).split('/').pop()!;
  await context.unroute('**/api/dev/checkout/**');
  const paid = billing();
  paid.sessions[first].paidAt = Date.now();
  writeFileSync(BILLING, JSON.stringify(paid));

  await page.goto(`/app/${slug}?subscribed=13`);
  await hydrated(page);
  await expect(page.getByText('We haven’t heard about your payment yet')).toBeVisible();
  await page.getByRole('button', { name: START }).click();
  await expect(page.getByText('You’re on Standard. Thank you.')).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText('Live', { exact: true })).toBeVisible({ timeout: 20_000 });

  const over = billing();
  const { event } = over.sessions[first];
  event.changes = [{ type: 'ended', subscriptionId: event.subscriptionId }];
  writeFileSync(BILLING, JSON.stringify(over));
  await page.request.get(`/api/dev/checkout/${first}`, { maxRedirects: 0 });
  await page.goto(`/app/${slug}`);
  await hydrated(page);
  await page.getByRole('button', { name: 'Start Standard again' }).click();
  await expect(page.getByText('You’re on Standard. Thank you.')).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('#plan')).toContainText('Standard, $19 a month.');
  const bought = Object.values(billing().sessions).filter((s) => s.event.showId === event.showId && s.paidAt);
  expect(bought).toHaveLength(2);
});
