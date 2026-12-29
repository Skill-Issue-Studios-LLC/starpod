import type { Page } from '@playwright/test';

import { episodes, trailer } from '../fixture-site/feed/episodes';
import { expect, test } from './fixture';

const start = (page: Page) =>
  page.getByRole('button', { name: 'Start with the trailer' });

test('a first visit can start with the trailer, which is no episode', async ({
  page,
  browserName
}) => {
  test.skip(
    browserName === 'firefox' && !!process.env.CI,
    "CI's Firefox has no audio output"
  );
  await page.goto('/');
  await expect(page.locator('[data-explorer][data-live]')).toBeAttached();
  await expect(page.locator('.xp-card')).toHaveCount(episodes.length);
  await expect(page.locator(`.xp-card[data-id="${trailer.guid}"]`)).toHaveCount(0);

  await start(page).click();
  await expect(page.getByRole('button', { name: 'Pause the trailer' })).toBeVisible();
  const player = page.locator('#player');
  await expect(player).toContainText(trailer.title);
  await expect(player).not.toContainText('undefined');
  // It has no page to open.
  await player.getByRole('button', { name: /Open the now-playing card/ }).click();
  await expect(
    player.getByRole('button', { name: /Close the now-playing card/ })
  ).toBeVisible();
  await expect(player.getByRole('link', { name: 'Open the episode' })).toHaveCount(0);
});

test('someone who has played an episode is not offered the trailer', async ({ page }) => {
  await page.addInitScript(
    (id) => localStorage.setItem(`starpod:pos:${id}`, '900'),
    episodes[3]!.guid
  );
  await page.goto('/');
  await expect(page.getByRole('button', { name: /^Play episode$/ })).toBeVisible();
  await expect(start(page)).toBeHidden();

  await page.locator('a[href="/about"]:visible').first().click();
  await page.waitForURL('**/about');
  await page.locator('a[href="/"]:visible').first().click();
  await expect(page.getByRole('button', { name: /^Play episode$/ })).toBeVisible();
  await expect(start(page)).toBeHidden();
});

test('the offer takes no room of its own, at any width', async ({ page }) => {
  await page.goto('/');
  const places = async () => {
    const tops: Array<number> = [];
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      tops.push(
        await page
          .locator('[data-explorer]')
          .evaluate((el) => Math.round(el.getBoundingClientRect().top + scrollY))
      );
    }
    return tops;
  };
  await expect(start(page)).toBeVisible();
  const offered = await places();
  await page.evaluate(
    (id) => localStorage.setItem(`starpod:pos:${id}`, '900'),
    episodes[3]!.guid
  );
  await page.reload();
  await expect(start(page)).toBeHidden();
  expect(await places()).toEqual(offered);
});
