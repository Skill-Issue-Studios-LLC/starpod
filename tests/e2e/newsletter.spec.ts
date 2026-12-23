import type { Page } from '@playwright/test';

import { expect, test } from './fixture';

const ENDPOINT = 'https://buttondown.com/api/emails/embed-subscribe/fixture';

/** The provider, answered here: what each signup posted. */
async function provider(page: Page) {
  const posts: Array<string | null> = [];
  await page.context().route(ENDPOINT, (route) => {
    posts.push(route.request().postData());
    return route.fulfill({ contentType: 'text/html', body: '<h1>Almost there</h1>' });
  });
  return posts;
}
const field = (page: Page) => page.getByRole('textbox', { name: 'Email' });
const subscribe = (page: Page) => page.getByRole('button', { name: 'Subscribe' });

for (const javaScriptEnabled of [true, false]) {
  test.describe(`newsletter ${javaScriptEnabled ? 'with' : 'without'} JavaScript`, () => {
    test.use({ javaScriptEnabled });

    test('posts the address to the provider, in a tab of its own', async ({ page }) => {
      const posts = await provider(page);
      await page.goto('/about');
      await field(page).fill('listener@example.com');
      const opened = page.context().waitForEvent('page');
      await subscribe(page).click();
      const tab = await opened;
      await expect(tab.getByRole('heading', { name: 'Almost there' })).toBeVisible();
      expect(posts).toEqual(['email=listener%40example.com']);
      await expect(page).toHaveURL(/\/about$/);
      if (javaScriptEnabled) {
        await expect(page.getByRole('status')).toContainText('Buttondown opened in a new tab');
      }
    });
  });
}

test('an address that is not one is never sent', async ({ page }) => {
  const posts = await provider(page);
  await page.goto('/about');
  await field(page).fill('listener');
  await subscribe(page).click();
  await expect(field(page)).toBeFocused();
  expect(await field(page).evaluate((el: HTMLInputElement) => el.validity.valid)).toBe(false);
  await expect(page.getByRole('status')).toBeEmpty();
  expect(posts).toEqual([]);
});
