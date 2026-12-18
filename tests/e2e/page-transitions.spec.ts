import type { Page } from '@playwright/test';

import { expect, test } from './fixture';

// A page change takes most of a second to play, and the browser aims every
// click made meanwhile at the transition's overlay (<html>). The last click
// must still win.

const place = async (page: Page, name: string) => {
  const link = page.locator('.rail-nav').getByRole('link', { name });
  const box = (await link.boundingBox())!;
  return [box.x + box.width / 2, box.y + box.height / 2] as const;
};

/** Clicks Contact, and returns while its page is still rising in. */
async function midway(page: Page) {
  await page.goto('/');
  await page.evaluate(() => document.fonts.ready);
  const about = await place(page, 'About');
  const contact = await place(page, 'Contact');
  await page.evaluate(() => {
    const counts = window as unknown as { swaps: Array<string> };
    counts.swaps = [];
    document.addEventListener('astro:after-swap', () =>
      counts.swaps.push(location.pathname)
    );
  });
  await page.mouse.click(...contact);
  await page.waitForURL('**/contact');
  await page.waitForFunction(() =>
    document
      .getAnimations()
      .some((a) =>
        (a.effect as KeyframeEffect | null)?.pseudoElement?.startsWith(
          '::view-transition'
        )
      )
  );
  return { about, contact };
}
const swaps = (page: Page) =>
  page.evaluate(() => (window as unknown as { swaps: Array<string> }).swaps);
const played = (page: Page) =>
  page.waitForFunction(
    () => !document.documentElement.hasAttribute('data-astro-transition')
  );

test('a click made while a page arrives is followed, once', async ({ page }) => {
  const { about } = await midway(page);
  await page.mouse.click(...about);
  await page.waitForURL('**/about');
  await played(page);
  expect(await swaps(page)).toEqual(['/contact', '/about']);
});

test('a ⌘-click made while a page arrives still opens its own tab', async ({
  page,
  context
}) => {
  const { about } = await midway(page);
  const opened = context.waitForEvent('page');
  await page.keyboard.down('ControlOrMeta');
  await page.mouse.click(...about);
  await page.keyboard.up('ControlOrMeta');
  await (await opened).waitForURL('**/about', { waitUntil: 'commit' });
  await played(page);
  expect(await swaps(page)).toEqual(['/contact']);
  expect(new URL(page.url()).pathname).toBe('/contact');
});

test('the second half of a double click opens nothing on the page it lands on', async ({
  page
}) => {
  const { about } = await midway(page);
  await page.mouse.move(...about);
  await page.mouse.down({ clickCount: 2 });
  await page.mouse.up({ clickCount: 2 });
  await played(page);
  await page.waitForTimeout(200);
  expect(await swaps(page)).toEqual(['/contact']);
});

test('a field clicked while its page arrives takes the typing', async ({ page }) => {
  await midway(page);
  const box = (await page.getByLabel('Name').boundingBox())!;
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await expect(page.getByLabel('Name')).toBeFocused();
});
