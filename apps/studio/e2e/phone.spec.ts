import { expect, test } from '@playwright/test';

test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

test('the landing page fits a phone and its links are big enough to tap', async ({ page }) => {
  await page.route('https://whiskey.fm/**', (route) => route.fulfill({ contentType: 'text/html', body: '' }));
  await page.goto('/');

  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  const targets = [
    page.getByRole('banner').getByRole('link', { name: 'Sign in' }),
    page.getByRole('banner').getByRole('link', { name: 'Get started' }),
    page.locator('summary').first(),
    page.getByRole('contentinfo').getByRole('link', { name: 'Privacy' })
  ];
  for (const target of targets) {
    expect((await target.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
});

test('the header keeps to one line on the narrowest phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.route('https://whiskey.fm/**', (route) => route.fulfill({ contentType: 'text/html', body: '' }));
  await page.goto('/');
  for (const name of ['Sign in', 'Get started']) {
    const link = page.getByRole('banner').getByRole('link', { name });
    expect(
      await link.evaluate((el) => {
        const text = document.createRange();
        text.selectNodeContents(el);
        return new Set([...text.getClientRects()].map((line) => Math.round(line.top))).size;
      }),
      name
    ).toBe(1);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
});

test('sign-in speaks to new and returning people alike', async ({ page }) => {
  await page.goto('/sign-in');
  await expect(page.getByRole('heading', { name: 'Start your Starpod site' })).toBeVisible();
  await expect(page.getByText('sign in or create your account')).toBeVisible();
});
