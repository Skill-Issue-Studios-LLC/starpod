import type { Page } from '@playwright/test';

import { expect, hydrated, signIn, test } from './fixture';

// SHOTS=<dir> saves a screenshot at each step, for looking at the pages.
const shot = async (page: Page, name: string, fullPage = false) => {
  if (process.env.SHOTS) {
    await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage });
  }
};

for (const { width, height, name } of [
  { width: 1440, height: 900, name: 'desktop' },
  { width: 390, height: 844, name: 'phone' }
]) {
  test.describe(name, () => {
    test.use({ viewport: { width, height } });

    test('paste a feed, edit beside the preview, subscribe and publish', async ({ page, feedUrl }) => {
      test.setTimeout(90_000);
      const slug = `fixture-${name}-${Date.now()}`;
      await signIn(page, `host-${name}-${Date.now()}@example.com`);

      // No shows yet: straight to onboarding.
      await expect(page).toHaveURL(/\/app\/new$/);
      await hydrated(page);
      await shot(page, `${name}-1-paste`);
      await page.getByLabel('Your show’s name or link').fill('https://not a feed');
      await page.getByRole('button', { name: 'Find my show' }).click();
      await expect(page.getByText('That does not look like a web address.')).toBeVisible();
      await page.getByLabel('Your show’s name or link').fill(feedUrl.replace('show.xml', 'gone.xml'));
      await page.getByRole('button', { name: 'Find my show' }).click();
      await expect(page.getByText('Nothing is at that address (404).')).toBeVisible();

      await page.getByLabel('Your show’s name or link').fill(feedUrl);
      await page.getByRole('button', { name: 'Find my show' }).click();
      await expect(page.getByRole('heading', { name: 'The Fixture Show' })).toBeVisible();
      await expect(page.getByText('71 episodes · Hosted by AdaTheHost and Grace Byte')).toBeVisible();
      await expect(page.getByText('Available.')).toBeVisible();
      await shot(page, `${name}-2-found`);

      const address = page.getByLabel('Your site’s address');
      await address.fill('www');
      await expect(page.getByText('That address is reserved.')).toBeVisible();
      await address.fill(slug);
      await expect(page.getByText('Available.')).toBeVisible();
      await page.getByRole('button', { name: 'Create my site' }).click();
      await expect(page).toHaveURL(new RegExp(`/app/${slug}$`));

      // Filled in from the feed, with the first preview building.
      const tagline = page.getByLabel('Tagline');
      await expect(tagline).toHaveValue('The Fixture Show is a made-up podcast that exists to test Starpod.');
      await expect(page.getByRole('link', { name: /AdaTheHost/ })).toBeVisible();
      await expect(page.getByText('Your site is not live yet')).toBeVisible({ timeout: 15_000 });
      await shot(page, `${name}-3-settings`);

      // Edits before the island hydrates would be lost.
      await hydrated(page);
      await tagline.fill('Five minutes of silence, every week.');
      await page.getByRole('radio', { name: 'Coral' }).click();
      if (name === 'desktop') {
        // The stub site took the new theme through the bridge, before any build.
        const preview = page.frameLocator('iframe[title="Your site, as last built"]');
        await expect
          .poll(() => preview.locator('#starpod-preview-theme').evaluate((style) => style.textContent))
          .toContain('--accent: oklch(62% 0.15 35)');
        await expect(page.getByText('Color changes show here as you make them.')).toBeVisible();
        // Reloaded on its own, the frame gets the theme again: checked once
        // the new document is in, not on the one about to go.
        const framed = () => page.waitForEvent('framenavigated', (f) => f.parentFrame() === page.mainFrame());
        const reloaded = framed();
        await preview.locator('body').evaluate(() => location.reload());
        await reloaded;
        await expect
          .poll(() => preview.locator('#starpod-preview-theme').evaluate((style) => style.textContent).catch(() => null))
          .toContain('--accent: oklch(62% 0.15 35)');
        await expect(page.getByText('Color changes show here as you make them.')).toBeVisible();
        // Led to a page with no bridge, the frame takes no live colors, and
        // the preview stops saying it does.
        const left = framed();
        await preview.locator('body').evaluate(() => {
          location.href = 'data:text/html,<p>Somewhere else</p>';
        });
        await left;
        await expect(page.getByText('Color changes show here as you make them.')).toBeHidden();
      }
      await page.getByRole('button', { name: 'Add a link' }).click();
      await page.getByLabel('Label').fill('Store');
      await page.getByLabel('Address', { exact: true }).fill('https://store.example.com');
      await expect(page.getByLabel('Icon')).toHaveValue('store');
      await expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();

      await page.getByRole('button', { name: 'Update preview' }).click();
      await expect(page.getByText('Updating your preview…').first()).toBeVisible();
      await shot(page, `${name}-4-building`);
      await expect(page.getByText('Preview updated')).toBeVisible({ timeout: 15_000 });
      await shot(page, `${name}-5-preview-ready`);
      await shot(page, `${name}-5-settings-full`, true);
      await expect(page.getByText('Your site is not live yet')).toBeVisible({ timeout: 10_000 });

      if (name === 'phone') {
        await page.getByRole('button', { name: 'Preview', exact: true }).click();
        await expect(page.locator('iframe[title="Your site, as last built"]')).toBeVisible();
        await shot(page, `${name}-6-preview-open`);
        // A modal: focus starts on Close, the settings behind are out of
        // reach, and Escape hands focus back to the Preview button.
        const close = page.getByRole('button', { name: 'Close' });
        await expect(close).toBeFocused();
        await expect(page.getByRole('dialog', { name: 'Preview of your site' })).toBeVisible();
        const behind = page.getByRole('button', { name: 'Start 14-day free trial' });
        expect(await behind.evaluate((button) => button.closest('[inert]') !== null)).toBe(true);
        await page.keyboard.press('Escape');
        await expect(page.getByRole('button', { name: 'Preview', exact: true })).toBeFocused();
        // Escape with focus inside the site closes it too.
        await page.getByRole('button', { name: 'Preview', exact: true }).click();
        await page.frameLocator('iframe[title="Your site, as last built"]').locator('body').click();
        await page.keyboard.press('Escape');
        await expect(page.getByRole('dialog', { name: 'Preview of your site' })).toHaveCount(0);
        await page.getByRole('button', { name: 'Preview', exact: true }).click();
        await close.click();
      }

      // A trial cannot go live: Publish is Standard's checkout, which the fake pays at once.
      await page.getByRole('button', { name: 'Start 14-day free trial' }).click();
      await expect(page).toHaveURL(new RegExp(`/app/${slug}$`));
      await expect(page.getByText('You’re on Standard. Thank you.')).toBeVisible();
      await expect(page.getByText('Publishing your site…')).toBeVisible();
      await shot(page, `${name}-7-publishing`);
      await expect(page.getByText('Live', { exact: true })).toBeVisible({ timeout: 15_000 });
      await shot(page, `${name}-8-live`);

      // What was published is what comes back.
      await page.reload();
      await hydrated(page);
      await expect(page.getByLabel('Tagline')).toHaveValue('Five minutes of silence, every week.');
      await expect(page.getByRole('radio', { name: 'Coral' })).toBeChecked();
      await expect(page.getByLabel('Label')).toHaveValue('Store');
      await expect(page.getByText('not published')).toHaveCount(0);
      await expect(page.getByText('Your site is not live yet')).toHaveCount(0);

      // An edit after going live counts as one change.
      // The reload below must find it: "Saved" still shows from before the edit.
      const stored = page.waitForResponse((r) => r.url().endsWith('/draft') && r.request().method() === 'PUT' && r.ok());
      await page.getByLabel('Tagline').fill('Five minutes of silence, most weeks.');
      await stored;

      // Updating from the feed builds what is live, and leaves that edit unpublished.
      const updateButton = page.getByRole('button', { name: 'Update from feed' });
      await updateButton.click();
      await expect(page.getByText('Updating your site from your feed…')).toBeVisible();
      await expect(updateButton).toBeDisabled();
      await shot(page, `${name}-9-updating`);
      // Followed after a reload, it is still an update, so trying it again wouldn't publish the edit.
      await page.reload();
      await hydrated(page);
      await expect(page.getByText('Updating your site from your feed…')).toBeVisible();
      await expect(updateButton).toBeEnabled({ timeout: 15_000 });
      await expect(page.getByText('1 change not published')).toBeVisible();
      await page.getByText('1 change not published').click();
      await expect(page.getByRole('listitem').filter({ hasText: /^Tagline$/ })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Publish', exact: true })).toBeVisible();
      await shot(page, `${name}-9-changes`);

      // The plan says Standard, and Manage billing goes to the billing portal
      // (the fake's portal returns straight to the page).
      await expect(page.getByText(/^Standard, free until \w+ \d+.* \S+, then \$19 a month unless you cancel\./)).toBeVisible();
      await page.locator('#plan').scrollIntoViewIfNeeded();
      await shot(page, `${name}-10-plan`);
      await page.getByRole('link', { name: 'Manage billing' }).click();
      await expect(page).toHaveURL(new RegExp(`/app/${slug}#plan$`));
    });
  });
}

test('another account’s show is not found', async ({ page, feedUrl }) => {
  const slug = `fixture-owner-${Date.now()}`;
  await signIn(page, `owner-${Date.now()}@example.com`);
  await hydrated(page);
  await page.getByLabel('Your show’s name or link').fill(feedUrl);
  await page.getByRole('button', { name: 'Find my show' }).click();
  await page.getByLabel('Your site’s address').fill(slug);
  await expect(page.getByText('Available.')).toBeVisible();
  await page.getByRole('button', { name: 'Create my site' }).click();
  await expect(page).toHaveURL(new RegExp(`/app/${slug}$`));

  await page.context().clearCookies();
  await signIn(page, `other-${Date.now()}@example.com`);
  const response = await page.goto(`/app/${slug}`);
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'No show here' })).toBeVisible();
});
