import { violations } from './axe';
import { expect, hydrated, signIn, test } from './fixture';

test('a payment nobody confirms is looked for a while, then the page says what to do', async ({ page, feedUrl }) => {
  test.setTimeout(90_000);
  const slug = `fixture-wait-${Date.now()}`;
  await signIn(page, `wait-${Date.now()}@example.com`);
  await hydrated(page);
  await page.getByLabel('Your show’s name or link').fill(feedUrl);
  await page.getByRole('button', { name: 'Find my show' }).click();
  await page.getByLabel('Your site’s address').fill(slug);
  await expect(page.getByText('Available.')).toBeVisible();
  await page.getByRole('button', { name: 'Create my site' }).click();
  await expect(page).toHaveURL(new RegExp(`/app/${slug}$`), { timeout: 20_000 });

  // Back from checkout before Polar's event: it looks again, counting.
  const second = page.waitForRequest(/\?subscribed=2$/);
  await page.goto(`/app/${slug}?subscribed=1`);
  await expect(page.getByText('Confirming your payment…')).toBeVisible();
  await second;

  // Past the last look it stops, and offers one more.
  await page.goto(`/app/${slug}?subscribed=13`);
  await hydrated(page);
  await expect(page.getByText('We haven’t heard about your payment yet')).toBeVisible();
  await expect(page.getByText('You’re on Standard. Thank you.')).toHaveCount(0);
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/payment-wait.png` });
  expect(await violations(page)).toEqual([]);
  const again = page.waitForRequest(/\?subscribed=1$/);
  await page.getByRole('button', { name: 'Check again' }).click();
  await again;
});
