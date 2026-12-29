import { createShow, expect, shot, test } from './fixture';

// Pages that say what went wrong, outside the settings page.

test('a sign-in email that can’t be sent keeps the address, and says to try again', async ({ page }) => {
  const email = `unsent-${Date.now()}@example.com`;
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Email me a link' }).click();
  await expect(page.getByText('We could not send the email. Try again in a minute.')).toBeVisible();
  // The address is fine, so the field says what happened without calling it invalid.
  const field = page.getByLabel('Email');
  await expect(field).toHaveAccessibleDescription('We could not send the email. Try again in a minute.');
  await expect(field).not.toHaveAttribute('aria-invalid');
  await expect(page.getByLabel('Email')).toHaveValue(email);
  await shot(page, 'sign-in-unsent');
});

test('a claim that didn’t go through says to press it again', async ({ page, feedUrl }) => {
  test.setTimeout(90_000);
  await createShow(page, feedUrl, `claim-again-${Date.now()}@example.com`);
  await page.getByRole('button', { name: 'Create link' }).click();
  const claimUrl = await page.getByRole('textbox', { name: 'Claim link' }).inputValue();
  await page.goto(`${claimUrl}?again`);
  await expect(page.getByRole('alert').filter({ hasText: 'That didn’t go through, but your link still works.' })).toBeVisible();
  await shot(page, 'claim-again');
  await page.goto(claimUrl);
  await expect(page.getByRole('button', { name: 'Claim this site' })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('an unknown address gets a page of ours', async ({ page }) => {
  const response = await page.goto('/no-such-page');
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'No page here' })).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
  await shot(page, '404');
  await page.getByRole('link', { name: 'Go to the home page' }).click();
  await expect(page).toHaveURL(/\/$/);
});

test('the error page says whose fault it is and whom to write to', async ({ page }) => {
  await page.goto('/500');
  await expect(page.getByRole('heading', { name: 'Something went wrong' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'hello@starpod.studio' })).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
  await shot(page, '500');
});
