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
  await page.locator('#pricing').getByRole('link', { name: 'Preview your show free' }).click();
  await expect(page).toHaveURL(/\/sign-in$/);

  await expect(page.getByText('14 days free when you go live, then $19/mo')).toBeVisible();
  await expect(page.getByRole('link', { name: 'terms' })).toHaveAttribute('href', '/terms');
  await expect(page.getByRole('link', { name: 'privacy page' })).toHaveAttribute('href', '/privacy');

  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Email me a link' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();

  // With no email sent, the page has the link.
  await page.getByRole('link', { name: 'Sign in with the link' }).click();
  // A new account has no show yet, so the app opens on onboarding.
  await expect(page).toHaveURL(/\/app\/new$/);
  await expect(page.getByText(`Signed in as ${email}`)).toBeVisible();

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await page.goto('/app');
  await expect(page).toHaveURL(/\/sign-in$/);
});

test('a sign-in link that was used says so, and asks for the email again', async ({ page }) => {
  const email = `twice-${Date.now()}@example.com`;
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Email me a link' }).click();
  await expect.poll(() => latestLink(email)).toBeTruthy();
  await page.goto(latestLink(email)!);
  await expect(page).toHaveURL(/\/app\/new$/);

  // Signed in, the link still leads to the app.
  await page.goto(latestLink(email)!);
  await expect(page).toHaveURL(/\/app\/new$/);

  await page.context().clearCookies();
  await page.goto(latestLink(email)!);
  await expect(page).toHaveURL(/\/sign-in\?/);
  const field = page.getByLabel('Email');
  await expect(field).toHaveAccessibleDescription('That sign-in link was used or has expired. Enter your email to get a new one.');
  await field.fill(email);
  await page.getByRole('button', { name: 'Email me a link' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
});
