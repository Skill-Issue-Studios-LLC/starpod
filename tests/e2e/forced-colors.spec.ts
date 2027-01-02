import type { Locator } from '@playwright/test';
import sharp from 'sharp';

import { expect, test } from './fixture';

// Windows high contrast drops gradients, shadows and fills, so whatever only
// those say has to be said again in system colors.

test.use({ viewport: { width: 1440, height: 900 } });

const ground = (locator: Locator) =>
  locator.evaluate((el) => getComputedStyle(el).backgroundColor);

/** The pixel at a fraction of the way across and down an element. */
async function pixel(locator: Locator, x: number, y: number) {
  const { data, info } = await sharp(await locator.screenshot())
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const at =
    (Math.floor(y * info.height) * info.width + Math.floor(x * info.width)) *
    info.channels;
  return [...data.subarray(at, at + 3)];
}
const apart = (a: Array<number>, b: Array<number>) =>
  Math.max(...a.map((value, i) => Math.abs(value - b[i]!)));

test('forced colors show what is chosen, the marks and the seek track', async ({
  page,
  browserName
}) => {
  test.skip(browserName === 'webkit', 'WebKit has no forced colors to emulate');
  // It plays a video, slowly in a busy Firefox.
  test.slow();
  await page.emulateMedia({ forcedColors: 'active' });
  await page.goto('/');
  await expect(page.locator('[data-explorer][data-live]')).toBeAttached();

  // The segmented controls, and the menus' radios.
  const kinds = page.locator('.xp-seg:has([name="kind"]) label');
  expect(await ground(kinds.nth(0))).not.toBe(await ground(kinds.nth(1)));
  await page.locator('.xp-sort').click();
  const radios = page.locator('#xp-sort .xp-radio');
  await expect
    .poll(async () => (await ground(radios.nth(0))) !== (await ground(radios.nth(1))))
    .toBe(true);
  await page.keyboard.press('Escape');

  // The follow marks, against the pill they sit in.
  const platform = page.locator('.rail .platform').first();
  expect(await ground(platform.locator('.platform-icon'))).not.toBe(
    await ground(platform)
  );

  // A card's kind, its glyph painted by a mask.
  expect(
    await page
      .locator('.xp-chip-kind')
      .first()
      .evaluate(
        (el) =>
          getComputedStyle(el, '::before').backgroundColor ===
          getComputedStyle(el).color
      )
  ).toBe(true);

  // The hero's play disc has a ground of its own.
  const disc = page.locator('.xp-hero .stage-play');
  expect(await ground(disc)).not.toMatch(/, 0\)|transparent/);

  await page
    .locator('.xp-hero')
    .getByRole('button', { name: 'Play episode', exact: true })
    .click();
  const media = page.locator('.island .medium-switch:visible');
  await expect(media).toBeVisible();
  expect(await ground(media.locator('[aria-checked="true"]'))).not.toBe(
    await ground(media.locator('[aria-checked="false"]'))
  );

  // The player's home, in its card.
  await page.keyboard.press('2');
  const homes = page.locator('.island[data-state="card"] .island-station:visible label');
  await expect(homes.filter({ has: page.locator(':checked') })).toHaveText('Card');
  await expect
    .poll(async () => (await ground(homes.filter({ hasText: 'Card' }))) !== (await ground(homes.filter({ hasText: 'Dock' }))))
    .toBe(true);

  const track = page.locator('.island .scrubber');
  await expect(track).toBeVisible();
  await expect
    .poll(async () => apart(await pixel(track, 0.8, 0.5), await pixel(track, 0.8, 0.1)))
    .toBeGreaterThan(120);
});
