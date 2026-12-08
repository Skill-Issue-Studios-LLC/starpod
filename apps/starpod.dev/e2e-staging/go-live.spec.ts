import { expect, test } from '@playwright/test';

import { cleanUp } from './cleanup';
import { staging } from './env';
import {
  accentRule,
  BUILD_MS,
  createShow,
  fetchSite,
  payWithTestCard,
  readyDeployment,
  storedPlan,
  tag
} from './helpers';

// (c) Start Standard on Stripe's real Checkout with the 4242 card; the
// webhook (forwarded by `stripe listen`) makes the plan active, and the
// production build on Vercel carries the edited tagline, the chosen accent
// and a host photo stored in Vercel Blob.
test.afterAll(() => cleanUp({ prefix: tag('golive') }));

// A 1×1 PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

test('subscribes through Stripe Checkout and publishes the edits to production', async ({ page }) => {
  test.setTimeout(2 * BUILD_MS + 10 * 60_000);
  const { slug, projectName } = await createShow(page, 'golive');
  const tagline = `Staging run ${staging.runId}, built for real.`;

  await page.getByLabel('Tagline').fill(tagline);
  await page.getByRole('radio', { name: 'Coral' }).click();

  const uploaded = page.waitForResponse((response) => response.url().endsWith('/photo'));
  await page.locator('#people input[type="file"]').first().setInputFiles({
    name: 'host.png',
    mimeType: 'image/png',
    buffer: PNG
  });
  const { url: photo } = (await (await uploaded).json()) as { url: string };
  expect(new URL(photo).hostname).toMatch(/\.blob\.vercel-storage\.com$/);
  const stored = await fetch(photo);
  expect(stored.status).toBe(200);
  expect(Buffer.from(await stored.arrayBuffer()).equals(PNG)).toBe(true);
  await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();

  const paidAt = Date.now();
  await page.getByRole('button', { name: 'Start Standard — $19/mo' }).click();
  await payWithTestCard(page);

  // Back from Checkout: the page waits for the webhook, then publishes.
  await expect(page).toHaveURL(new RegExp(`/app/${slug}`), { timeout: 60_000 });
  await expect(page.getByText('You’re on Standard. Thank you.')).toBeVisible();
  await expect.poll(async () => (await storedPlan(slug)).state, { timeout: 60_000 }).toBe('active');
  expect((await storedPlan(slug)).stripeSubscriptionId).toMatch(/^sub_/);
  await expect(page.getByText('Live', { exact: true })).toBeVisible({ timeout: BUILD_MS });

  const { url } = await readyDeployment(projectName, 'production', paidAt);
  const site = await fetchSite(url);
  expect(site.html).toContain(tagline);
  expect(site.css).toMatch(accentRule(35));

  // And at the show's free address, once Vercel has its certificate.
  const address = `https://${slug}.${staging.env('SITES_DOMAIN')}`;
  await expect
    .poll(async () => (await fetch(address).then((r) => r.text()).catch(() => '')).includes(tagline), {
      timeout: 5 * 60_000,
      intervals: [10_000]
    })
    .toBe(true);
});
