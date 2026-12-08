import { expect, test } from '@playwright/test';

import { cleanUp } from './cleanup';
import { signIn, tag } from './helpers';

// (a) Better Auth's magic link, sent by Resend to its delivered@ test inbox
// and read back through Resend's API.
test.afterAll(() => cleanUp({ prefix: tag('signin') }));

test('signs in with a link Resend sent, and signs out', async ({ page }) => {
  await page.goto('/app');
  await expect(page).toHaveURL(/\/sign-in$/);

  const email = await signIn(page, 'signin');
  // A new account has no show yet, so the app opens on onboarding.
  await expect(page).toHaveURL(/\/app\/new$/);
  await expect(page.getByText(`Signed in as ${email}`)).toBeVisible();

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/sign-in$/);
  await page.goto('/app');
  await expect(page).toHaveURL(/\/sign-in$/);
});
