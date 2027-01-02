import { readFileSync, writeFileSync } from 'node:fs';

import type { Page } from '@playwright/test';

import { createShow, expect, hydrated, latestLink, shot, test } from './fixture';

// What an owner sees when something fails: what happened, and what to do.

const saveState = (page: Page) => page.getByRole('status').filter({ hasText: /^\s*(Not saved|Saving…|Saved)$/ });
const problem = (page: Page, text: string | RegExp) => page.getByRole('alert').filter({ hasText: text });

test('edits made signed out say so, and save after signing in again in another tab', async ({ page, feedUrl }) => {
  test.setTimeout(90_000);
  const email = `signed-out-${Date.now()}@example.com`;
  await createShow(page, feedUrl, email);

  await page.context().clearCookies();
  await page.getByLabel('Tagline').fill('Written while signed out.');
  await expect(saveState(page)).toHaveText('Not saved');
  const reason = problem(page, 'You’re signed out, so your changes aren’t saved.');
  await expect(reason).toBeVisible();
  // It stays put while typing goes on.
  await page.getByLabel('Tagline').fill('Written while signed out, and more.');
  await expect(saveState(page)).toHaveText('Not saved');
  // Preview gives the same reason.
  await page.getByRole('button', { name: 'Update preview' }).click();
  await expect(problem(page, 'The preview failed: You’re signed out, so your changes aren’t saved.')).toBeVisible();
  await shot(page, 'save-signed-out');
  await page.getByRole('button', { name: 'Dismiss' }).click();

  const before = latestLink(email);
  const popup = page.waitForEvent('popup');
  await reason.getByRole('link', { name: /Sign in/ }).click();
  const other = await popup;
  await other.getByLabel('Email').fill(email);
  await other.getByRole('button', { name: 'Email me a link' }).click();
  await expect.poll(() => latestLink(email)).not.toBe(before);
  await other.goto(latestLink(email)!);

  await expect(saveState(page)).toHaveText('Saved', { timeout: 10_000 });
  await expect(reason).toHaveCount(0);
  await page.reload();
  await expect(page.getByLabel('Tagline')).toHaveValue('Written while signed out, and more.');
});

test('a failed save says why, and is tried again only where that can help', async ({ page, feedUrl }) => {
  test.setTimeout(90_000);
  await createShow(page, feedUrl, `unsaved-${Date.now()}@example.com`);
  const tagline = page.getByLabel('Tagline');
  let answer: number | 'none' = 'none';
  let tries = 0;
  await page.route('**/draft', (route) => {
    if (route.request().method() !== 'PUT') return route.continue();
    tries++;
    return answer === 'none' ? route.abort() : route.fulfill({ status: answer, json: {} });
  });

  await tagline.fill('One');
  await expect(problem(page, 'We could not reach Starpod, so your changes aren’t saved yet.')).toBeVisible();
  await shot(page, 'save-unreached');
  answer = 500;
  await expect(problem(page, 'Something went wrong on our side, so your changes aren’t saved yet.')).toBeVisible({ timeout: 10_000 });
  await shot(page, 'save-our-fault');
  answer = 400;
  await expect(problem(page, 'Starpod could not accept your last change, so it isn’t saved.')).toBeVisible({ timeout: 10_000 });
  await shot(page, 'save-refused');
  const refused = tries;
  await page.waitForTimeout(4_000);
  expect(tries).toBe(refused);
  answer = 404;
  await tagline.fill('Two');
  await expect(problem(page, 'This show isn’t on the account you’re signed in to, so')).toBeVisible();
  await shot(page, 'save-gone');
  await page.unroute('**/draft');
  await tagline.fill('Three');
  await expect(saveState(page)).toHaveText('Saved');
});

test('a refused save isn’t tried again, though the one before it would have been', async ({ page, feedUrl }) => {
  test.setTimeout(90_000);
  await createShow(page, feedUrl, `queued-${Date.now()}@example.com`);
  const tagline = page.getByLabel('Tagline');
  await page.clock.install();
  let fail = () => {};
  const failed = new Promise<void>((resolve) => (fail = resolve));
  let tries = 0;
  await page.route('**/draft', async (route) => {
    if (route.request().method() !== 'PUT') return route.continue();
    if (++tries > 1) return route.fulfill({ status: 400, json: {} });
    await failed;
    return route.fulfill({ status: 500, json: {} });
  });

  await tagline.fill('One');
  await page.clock.runFor(1_000);
  await expect.poll(() => tries).toBe(1);
  await tagline.fill('Two');
  // Past its debounce, the second save waits for the first.
  await page.clock.runFor(1_000);
  fail();
  await expect(problem(page, 'Starpod could not accept your last change, so it isn’t saved.')).toBeVisible();
  // Past the time of a retry, which would be asked for before this is.
  await page.clock.runFor(4_000);
  await page.evaluate(() => fetch('/'));
  expect(tries).toBe(2);
});

test('a new claim link whose answer is cut off takes the old, dead one away', async ({ page, feedUrl }) => {
  test.setTimeout(90_000);
  await createShow(page, feedUrl, `cut-off-${Date.now()}@example.com`);
  const plan = page.locator('#plan');
  const link = plan.getByRole('textbox', { name: 'Claim link' });
  await plan.getByRole('button', { name: 'Create link' }).click();
  await expect(link).toHaveValue(/\/claim\//);

  await page.route('**/claim', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"url":"ht' }));
  await plan.getByRole('button', { name: 'Make a new link' }).click();
  await expect(plan.getByRole('alert')).toHaveText('We could not reach Starpod. Check your connection and try again.');
  await expect(link).toHaveCount(0);

  await page.unroute('**/claim');
  await plan.getByRole('button', { name: 'Create link' }).click();
  await expect(link).toHaveValue(/\/claim\//);
  await expect(plan.getByRole('alert')).toHaveCount(0);
});

test('requests that never reach Starpod say it was the connection', async ({ page, feedUrl }) => {
  test.setTimeout(90_000);
  const slug = await createShow(page, feedUrl, `unreached-${Date.now()}@example.com`);
  const unreached = 'We could not reach Starpod. Check your connection and try again.';

  await page.route('**/claim', (route) => route.abort());
  await page.getByRole('button', { name: 'Create link' }).click();
  await expect(page.locator('#plan').getByRole('alert')).toHaveText(unreached);
  await shot(page, 'claim-link-unreached', page.locator('#plan').getByRole('alert'));

  await page.route('**/domains', (route) => route.abort());
  await page.getByLabel('Your domain').fill('myshow.fm');
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.locator('#domain').getByRole('alert')).toHaveText(unreached);
  await shot(page, 'domain-unreached', page.locator('#domain').getByRole('alert'));

  // A photo that is too large isn't sent; one Vercel refuses gives the limit too.
  let sent = 0;
  await page.route('**/photo', (route) => {
    sent++;
    return route.fulfill({ status: 413, contentType: 'text/plain', body: 'Request Entity Too Large' });
  });
  await page.goto(`/app/${slug}/people/grace-byte`);
  await hydrated(page);
  const file = (size: number) => ({ name: 'me.jpg', mimeType: 'image/jpeg', buffer: Buffer.alloc(size) });
  const upload = page.locator('input[type="file"]').first();
  await upload.setInputFiles(file(4 * 1024 * 1024 + 1));
  await expect(problem(page, 'Use a photo of 4 MB or less.')).toBeVisible();
  expect(sent).toBe(0);
  await shot(page, 'photo-too-large');
  await upload.setInputFiles(file(10));
  await expect.poll(() => sent).toBe(1);
  await expect(problem(page, 'Use a photo of 4 MB or less.')).toBeVisible();
  await page.unroute('**/photo');
  await page.route('**/photo', (route) => route.abort());
  await upload.setInputFiles(file(10));
  await expect(problem(page, unreached)).toBeVisible();
  await shot(page, 'photo-unreached');
});

test('artwork that can’t be read isn’t called gray', async ({ page, feedUrl }) => {
  test.setTimeout(90_000);
  await createShow(page, feedUrl, `artwork-${Date.now()}@example.com`);
  await page.route('**/artwork?*', (route) => route.fulfill({ status: 502 }));
  await page.route(/fixture\.example\/.*\.(jpe?g|png|svg|webp)/, (route) => route.abort());
  await page.reload();
  await expect(page.getByText('We could not read the colors in your artwork, so pick a preset.')).toBeVisible();
  await shot(page, 'artwork-unreadable', page.getByText('We could not read the colors'));
});

test('signed out, the claim and billing addresses lead to sign-in, not to JSON', async ({ page }) => {
  await page.goto('/api/claim/some-token');
  await expect(page).toHaveURL(/\/sign-in\?next=%2Fclaim%2Fsome-token$/);
  await page.goto('/api/shows/some-show/billing');
  await expect(page).toHaveURL(/\/sign-in$/);
});

test('billing paid for with another email says so in the settings, not as JSON', async ({ page, feedUrl }) => {
  test.setTimeout(90_000);
  const slug = await createShow(page, feedUrl, `payer-${Date.now()}@example.com`);
  await page.getByRole('button', { name: 'Start Standard — $19/mo' }).click();
  await expect(page.getByText('Live', { exact: true })).toBeVisible({ timeout: 20_000 });
  // Polar's checkout lets the payer type any email.
  const file = '.data/fake-billing.json';
  const state = JSON.parse(readFileSync(file, 'utf8')) as { sessions: Record<string, { email: string; successUrl: string }> };
  Object.values(state.sessions).find(({ successUrl }) => successUrl.includes(`/app/${slug}?`))!.email = 'payer@elsewhere.example';
  writeFileSync(file, JSON.stringify(state));

  await page.getByRole('link', { name: 'Manage billing' }).click();
  await expect(page).toHaveURL(new RegExp(`/app/${slug}\\?billing=refused#plan$`));
  const plan = page.locator('#plan');
  await expect(plan.getByRole('alert')).toHaveText(
    'This show’s subscription was paid for with a different email address. To manage it, use the link in the emails Polar sent there.'
  );
  await expect(plan.getByRole('link', { name: 'Manage billing' })).toBeVisible();
  await shot(page, 'billing-other-email', plan);
});
