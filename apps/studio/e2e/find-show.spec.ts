import { rmSync } from 'node:fs';

import type { Page } from '@playwright/test';

import { updateJson } from '../src/server/platform/fake/files';
import { DIRECTORY_FILE } from '../src/server/platform/fake/directory';
import type { ListedShow } from '../src/server/platform/types';
import { expect, hydrated, signIn, test } from './fixture';

// SHOTS=<dir> saves a screenshot at each step, for looking at the pages.
const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}.png`, fullPage: true });
};

const list = (shows: ListedShow[]) => updateJson<ListedShow[]>(DIRECTORY_FILE, [], () => shows);
test.afterEach(() => rmSync(DIRECTORY_FILE, { force: true }));

for (const { width, height, name } of [
  { width: 1440, height: 900, name: 'desktop' },
  { width: 390, height: 844, name: 'phone' }
]) {
  test.describe(name, () => {
    test.use({ viewport: { width, height } });

    test('a show is found by its name, with the keyboard', async ({ page, feedUrl }) => {
      list([
        { appleId: '1', title: 'The Fixture Show', author: 'AdaTheHost and Grace Byte', artwork: 'https://art.fixture.example/show.jpg', feedUrl },
        { appleId: '2', title: 'The Fixture Show Rewatched: Every Silent Episode, Discussed at Great Length', author: 'Fans of Silence', feedUrl: feedUrl.replace('show', 'gone') }
      ]);
      await signIn(page, `find-${name}-${Date.now()}@example.com`);
      await hydrated(page);
      const field = page.getByLabel('Your show’s name or link');
      await expect(field).toBeFocused();
      await shot(page, `${name}-find-1-ask`);

      // No such show, and Apple out of reach: said beside the field, which keeps focus.
      await field.fill('Nobody’s Podcast');
      await page.keyboard.press('Enter');
      await expect(field).toHaveAccessibleDescription(/no show by that name.*paste your show’s RSS feed address/);
      await expect(field).toBeFocused();
      await shot(page, `${name}-find-2-none`);
      await field.fill('Apple is down');
      await page.keyboard.press('Enter');
      await expect(field).toHaveAccessibleDescription(/could not search Apple Podcasts/);
      await field.fill('https://open.spotify.com/show/19jTsKQyfHqTnYCb7OLWcS');
      await page.keyboard.press('Enter');
      await expect(field).toHaveAccessibleDescription(/type your show’s name instead/);

      await field.fill('fixture show');
      await page.keyboard.press('Enter');
      await expect(page.getByRole('heading', { name: '2 shows found. Which is yours?' })).toBeFocused();
      await expect(page.getByRole('listitem')).toHaveCount(2);
      await shot(page, `${name}-find-3-matches`);

      // Apple's address for the second is an old one: what the read found is said, and both stay to pick from.
      await page.keyboard.press('Tab');
      await page.keyboard.press('Tab');
      await expect(page.getByRole('button', { name: /Rewatched/ })).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(field).toBeFocused();
      await expect(field).toHaveAccessibleDescription(/Apple Podcasts lists for The Fixture Show Rewatched.*could not be read\. Nothing is at that address \(404\)/);
      await shot(page, `${name}-find-4-old-address`);

      await page.getByRole('button', { name: /AdaTheHost/ }).click();
      await expect(page.getByRole('heading', { name: 'The Fixture Show' })).toBeFocused();
      await expect(page.getByText('71 episodes · Hosted by AdaTheHost and Grace Byte')).toBeVisible();
      await shot(page, `${name}-find-5-found`);

      // Back to the same choices.
      await page.getByRole('button', { name: 'Not your show? Look again' }).click();
      await expect(page.getByRole('listitem')).toHaveCount(2);
      await expect(field).toHaveValue('fixture show');
      expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    });
  });
}

test('an Apple Podcasts link and the show’s website both lead to its feed', async ({ page, feedUrl }) => {
  list([{ appleId: '1552776603', title: 'The Fixture Show', feedUrl }]);
  await signIn(page, `links-${Date.now()}@example.com`);
  await hydrated(page);
  for (const link of ['https://podcasts.apple.com/us/podcast/the-fixture-show/id1552776603', new URL('/', feedUrl).href]) {
    await page.getByLabel('Your show’s name or link').fill(link);
    await page.getByRole('button', { name: 'Find my show' }).click();
    await expect(page.getByRole('heading', { name: 'The Fixture Show' })).toBeVisible();
    await page.getByRole('button', { name: 'Not your show? Look again' }).click();
  }
});

test('finding a show needs an account', async ({ request }) => {
  expect((await request.post('/api/feed', { data: { show: 'Serial' } })).status()).toBe(401);
});
