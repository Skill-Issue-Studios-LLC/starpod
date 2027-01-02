import type { Page } from '@playwright/test';

import { createShow, expect, hydrated, test } from './fixture';

const shot = async (page: Page, name: string) => {
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/collections-${name}.png`, fullPage: true });
};
const saved = (page: Page) => expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();

test('a collection from the feed’s suggestion, and one put together by hand', async ({ page, feedUrl }) => {
  test.setTimeout(60_000);
  // A drag begun while the page scrolls smoothly misses its row.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const slug = await createShow(page, feedUrl, `collections-${Date.now()}@example.com`);

  // The fixture feed's episodes are mostly "<Series>, Part <n>".
  const section = page.locator('#collections');
  const suggested = section.getByRole('group', { name: 'Found in your feed' });
  await expect(suggested.getByRole('listitem').first()).toContainText('share this in their titles');
  await shot(page, '1-suggested');
  await suggested.getByRole('button', { name: 'Make a collection of JavaScript Signals' }).click();
  await expect(page).toHaveURL(new RegExp(`/app/${slug}/collections/javascript-signals$`));
  await expect(page.getByLabel('Name')).toHaveValue('JavaScript Signals');
  await expect(page.getByRole('switch', { name: 'Add episodes by title' })).toHaveAttribute('aria-checked', 'true');
  const episodes = page.getByRole('region', { name: 'Episodes, in the order they play' });
  await expect(episodes.getByRole('listitem').first()).toContainText('JavaScript Signals, Part');

  // Reordered by button and by dragging.
  const titles = () => episodes.locator('ol > li').allInnerTexts().then((all) => all.map((text) => text.split('\n')[0]));
  const [first, second, third] = await titles();
  await episodes.getByRole('button', { name: `Move ${first} down` }).click();
  expect((await titles()).slice(0, 3)).toEqual([second, first, third]);
  await episodes.locator('ol > li').nth(2).dragTo(episodes.locator('ol > li').nth(0));
  await expect.poll(async () => (await titles()).slice(0, 3)).toEqual([third, second, first]);
  await episodes.getByRole('button', { name: 'Oldest first' }).click();
  expect((await titles()).slice(0, 3)).toEqual([first, second, third]);

  // Taken out, it stays out, though its title has the words; found again, it is back.
  const count = Number((await episodes.getByText(/^\d+ episodes$/).innerText()).split(' ')[0]);
  await episodes.getByRole('button', { name: `Remove ${first}` }).click();
  await expect(episodes.getByText(`${count - 1} episodes`)).toBeVisible();
  await expect(page.getByRole('list', { name: 'Added by title' })).toHaveCount(0);
  await episodes.getByRole('searchbox').fill(first!.replace(/^\d+\. /, ''));
  await episodes.getByRole('button', { name: new RegExp(`^${first}.*Add$`) }).click();
  await expect(episodes.getByText(`${count} episodes`)).toBeVisible();
  await episodes.getByRole('button', { name: 'Oldest first' }).click();
  await saved(page);
  await shot(page, '2-series');

  // Saved, at an address of its own.
  await page.reload();
  await hydrated(page);
  expect((await titles())[0]).toBe(first);
  await page.getByRole('link', { name: 'All collections' }).click();
  await expect(suggested.getByRole('button', { name: 'Make a collection of JavaScript Signals' })).toHaveCount(0);

  await page.getByLabel('Add a collection').fill('Start here');
  await section.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page).toHaveURL(new RegExp(`/collections/start-here$`));
  await expect(page.getByText('No episodes yet. Find some below.')).toBeVisible();
  await episodes.getByRole('searchbox').fill('Six Hundred');
  await episodes.getByRole('button', { name: /Six Hundred Turns of Talk/ }).click();
  await expect(episodes).toContainText('1 episode');
  await page.getByLabel('Intro').fill('New here? Begin with this one.');
  await saved(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await shot(page, '3-phone');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  await page.getByRole('button', { name: 'Remove Start here' }).click();
  await expect(section.getByRole('link', { name: /Start here/ })).toHaveCount(0);
  await expect(section.getByRole('link', { name: /JavaScript Signals/ })).toBeVisible();
});
