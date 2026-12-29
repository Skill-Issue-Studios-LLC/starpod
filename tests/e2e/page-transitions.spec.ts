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

test('a press let go just after a page has arrived is followed', async ({ page }) => {
  const { about } = await midway(page);
  await page.mouse.move(...about);
  await page.mouse.down();
  await played(page);
  await page.mouse.up();
  await page.waitForURL('**/about');
  expect(await swaps(page)).toEqual(['/contact', '/about']);
});

test('a press held until another page has arrived follows nothing', async ({ page }) => {
  const { about } = await midway(page);
  await page.mouse.move(...about);
  await page.mouse.down();
  await page.evaluate(() => history.back());
  await expect.poll(async () => (await swaps(page)).length).toBe(2);
  await played(page);
  const back = new URL(page.url()).pathname;
  await page.mouse.up();
  await page.waitForTimeout(300);
  expect(await swaps(page)).toEqual(['/contact', back]);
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

for (const from of ['the page', 'another link']) {
  test(`a drag from ${from} onto a link while a page arrives follows nothing`, async ({
    page,
    browserName
  }) => {
    test.skip(browserName === 'firefox', 'The page has arrived by the drag here');
    const { about, contact } = await midway(page);
    await page.mouse.move(...(from === 'the page' ? ([700, 400] as const) : contact));
    await page.mouse.down();
    await page.mouse.move(...about, { steps: 6 });
    await page.mouse.up();
    await played(page);
    await page.waitForTimeout(300);
    expect(await swaps(page)).toEqual(['/contact']);
  });
}

test('a play disc clicked as the home page first arrives plays', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/about');
  await page.evaluate(() => document.fonts.ready);
  // The explorer's own script comes late, as on a slow connection.
  await page.route('**/_astro/*.js', async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 600));
    await route.fallback();
  });
  await page.evaluate(() =>
    document.addEventListener('astro:before-swap', ({ viewTransition }) => {
      void viewTransition.ready.then(() => (document.body.dataset.arriving = ''));
    })
  );
  await page.locator('.rail-nav').getByRole('link', { name: 'Episodes' }).click();
  await page.waitForSelector('body[data-arriving]', { state: 'attached' });
  const [x, y] = await page
    .locator('.xp-list .xp-card:not([hidden]) .row-play')
    .nth(1)
    .evaluate((disc) => {
      disc.scrollIntoView({ block: 'center', behavior: 'instant' });
      const box = disc.getBoundingClientRect();
      return [box.left + box.width / 2, box.top + box.height / 2] as const;
    });
  await page.mouse.click(x, y);
  await expect(page.locator('.xp-card[data-playing]')).toHaveCount(1);
});

for (const how of ['clicked', 'double-clicked', 'pressed from the keyboard']) {
  test(`a play disc ${how} before the home page's own scripts have run plays once they have`, async ({
    page
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/about');
    await page.evaluate(() => document.fonts.ready);
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route('**/_astro/*.js', async (route) => {
      await held;
      await route.fallback();
    });
    await page.evaluate(() =>
      document.addEventListener('astro:before-swap', ({ viewTransition }) => {
        const arrived = () => (document.body.dataset.arrived = '');
        viewTransition.finished.then(arrived, arrived);
      })
    );
    await page.locator('.rail-nav').getByRole('link', { name: 'Episodes' }).click();
    await page.waitForSelector('body[data-arrived]', { state: 'attached' });
    const disc = page.locator('.xp-list .xp-card:not([hidden]) .row-play').nth(1);
    if (how === 'clicked') {
      await disc.click();
    } else if (how === 'double-clicked') {
      await disc.dblclick();
    } else {
      await disc.press('Enter');
    }
    await expect(page.locator('.xp-card[data-playing]')).toHaveCount(0);
    release();
    await expect(page.locator('.xp-card[data-playing]')).toHaveCount(1);
  });
}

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
