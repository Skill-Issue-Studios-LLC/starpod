import { expect, test } from '@playwright/test';

import { cleanUp } from './cleanup';
import { staging } from './env';
import {
  accentRule,
  BUILD_MS,
  createShow,
  fetchSite,
  payWithTestCard,
  polar,
  productionTarget,
  readyDeployment,
  storedPlan,
  tag
} from './helpers';

// (c) Start Standard on Polar's sandbox checkout with the 4242 card; the
// webhook (forwarded by `polar webhook listen`) makes the plan active, and
// the production build on Vercel carries the edited tagline, the chosen
// accent and a host photo stored in Vercel Blob. Then Manage billing opens
// Polar's customer portal, and ending the subscription in Polar ends the
// plan through the webhook.
//
// The sandbox has no clock to fast-forward a renewal, so a failed renewal
// (past due) is covered by tests/polar.test.ts with signed payloads instead.
test.afterAll(() => cleanUp({ prefix: tag('golive') }));

// A 1×1 PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

test('subscribes through Polar, publishes the edits to production, and ends', async ({ page }) => {
  test.setTimeout(2 * BUILD_MS + 10 * 60_000);
  const { slug, projectName } = await createShow(page, 'golive');
  const tagline = `Staging run ${staging.runId}, built for real.`;

  await page.getByLabel('Tagline').fill(tagline);
  await page.getByRole('radio', { name: 'Coral' }).click();

  const uploaded = page.waitForResponse((response) => response.url().endsWith('/photo'), {
    timeout: 60_000
  });
  // A host's photo is set on their own page.
  await page.locator('#people li a').first().click();
  await expect(page).toHaveURL(new RegExp(`/app/${slug}/people/`));
  await page.locator('input[type="file"]').first().setInputFiles({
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
  await page.getByRole('link', { name: 'All people' }).click();

  const paidAt = Date.now();
  await page.getByRole('button', { name: 'Start Standard — $19/mo' }).click();
  await payWithTestCard(page);

  // Back from checkout: the page waits for the webhook, then publishes.
  await expect(page).toHaveURL(new RegExp(`/app/${slug}`), { timeout: 60_000 });
  await expect(page.getByText('You’re on Standard. Thank you.')).toBeVisible();
  await expect.poll(async () => (await storedPlan(slug)).state, { timeout: 60_000 }).toBe('active');
  const { subscriptionId } = await storedPlan(slug);
  expect(subscriptionId).toBeTruthy();
  await expect(page.getByText('Live', { exact: true })).toBeVisible({ timeout: BUILD_MS });

  const { id: live, url } = await readyDeployment(projectName, 'production', paidAt);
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
  // And the deployment Studio reads as production's is that build.
  expect(await productionTarget(projectName)).toBe(live);

  // Manage billing opens Polar's portal, signed in as this customer.
  await page.reload();
  await page.getByRole('link', { name: 'Manage billing' }).click();
  await expect(page).toHaveURL(/sandbox\.polar\.sh\/.*portal/, { timeout: 60_000 });

  // Polar ends the subscription; its webhook ends the plan.
  const revokedAt = Date.now();
  await polar().subscriptions.revoke(subscriptionId!);
  await expect.poll(async () => (await storedPlan(slug)).state, { timeout: 2 * 60_000 }).toBe('canceled');
  await page.goto(`/app/${slug}`);
  await expect(page.getByText('Standard has ended, so your site is offline.', { exact: false })).toBeVisible();

  // The webhook sent production the offline page, and the address serves it.
  const offline = await readyDeployment(projectName, 'production', revokedAt);
  expect(await fetch(offline.url).then((r) => r.text())).toContain('site is offline');
  await expect
    .poll(async () => (await fetch(address).then((r) => r.text()).catch(() => '')).includes('site is offline'), {
      timeout: 5 * 60_000,
      intervals: [10_000]
    })
    .toBe(true);
  expect(await productionTarget(projectName)).toBe(offline.id);
});
