import { readFileSync } from 'node:fs';

import { expect, test } from '@playwright/test';

// Runs against the fake mailer, which writes each address's latest link to
// .data/mail.json.
const latestLink = (email: string): string | undefined => {
  try {
    return JSON.parse(readFileSync('.data/mail.json', 'utf8'))[email];
  } catch {
    return undefined;
  }
};

test('signs in with an emailed link and signs out', async ({ page }) => {
  const email = `host-${Date.now()}@example.com`;

  // The landing page embeds the live whiskey.fm demo; answer it locally so a
  // slow whiskey.fm can't hold up the page's load event.
  await page.route('https://whiskey.fm/**', (route) => route.fulfill({ contentType: 'text/html', body: '' }));
  await page.goto('/');
  await page.getByRole('link', { name: 'Start with Standard' }).click();
  await expect(page).toHaveURL(/\/sign-in$/);

  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Email me a link' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();

  await expect.poll(() => latestLink(email)).toBeTruthy();
  await page.goto(latestLink(email)!);
  // A new account has no show yet, so the app opens on onboarding.
  await expect(page).toHaveURL(/\/app\/new$/);
  await expect(page.getByText(`Signed in as ${email}`)).toBeVisible();

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await page.goto('/app');
  await expect(page).toHaveURL(/\/sign-in$/);
});
