import { violations } from './axe';
import { createShow, expect, hydrated, shot, test } from './fixture';

test('an owner sees who visits once the site is live', async ({ page, feedUrl }) => {
  test.setTimeout(120_000);
  const slug = await createShow(page, feedUrl, `visitors-${Date.now()}@example.com`);
  const section = page.getByRole('region', { name: 'Visitors' });
  await expect(section).toContainText('Counts start once your site is live.');
  await expect(section.getByRole('switch', { name: 'Count visitors' })).toBeChecked();
  await shot(page, 'visitors-before', section);

  await page.getByRole('button', { name: 'Start Standard — $19/mo' }).click();
  await expect(page.getByText('Live', { exact: true })).toBeVisible({ timeout: 20_000 });
  await page.goto(`/app/${slug}`);
  await hydrated(page);
  await section.scrollIntoViewIfNeeded();
  await expect(section.getByRole('heading', { name: 'Top episodes' })).toBeVisible();
  await expect(section.getByRole('listitem').first()).toContainText('Color Bars and Other Quiet Pictures');
  await expect(section).toContainText('Direct or unknown');
  await expect(section).toContainText('United Kingdom');
  await page.mouse.move(0, 0);
  await expect(section.locator('[data-readout]')).toHaveText(/^Busiest, /);
  await section.locator('[data-bars] > div').first().hover();
  await expect(section.locator('[data-readout]')).toHaveText(/^\w+ \d+: 18 visitors, 31 page views$/);
  await shot(page, 'visitors-30d', section);
  expect(await violations(page, '#visitors')).toEqual([]);

  // As a finger leaves it: the last day tapped, and no pointer leaving the chart.
  await page.mouse.move(0, 0);
  await section.locator('[data-bars] > div').last().dispatchEvent('pointerenter', { pointerType: 'touch' });
  await expect(section.locator('[data-readout]')).not.toContainText('Busiest');
  await section.getByRole('button', { name: '12 months' }).focus();
  await page.keyboard.press('Enter');
  await expect(section.locator('[data-bars] > div')).toHaveCount(12);
  await section.getByText('Show as a table').click();
  await expect(section.getByRole('row')).toHaveCount(13);
  await shot(page, 'visitors-12mo', section);

  // Failing, then trying again.
  await page.route('**/visits?period=7d', (route) => route.fulfill({ status: 502, json: { error: 'No counts.' } }), { times: 1 });
  await section.getByRole('button', { name: '7 days' }).click();
  await expect(section.getByRole('alert')).toContainText('No counts.');
  await section.getByRole('button', { name: 'Try again' }).click();
  await expect(section.locator('[data-bars] > div')).toHaveCount(7);

  // Someone else's show, or none.
  expect((await page.request.get('/api/shows/nope/visits?period=7d')).status()).toBe(404);
});

test('a live site that isn’t counting yet says how to start', async ({ page, feedUrl }) => {
  test.setTimeout(120_000);
  const slug = await createShow(page, feedUrl, `uncounted-${Date.now()}@example.com`);
  await page.getByRole('button', { name: 'Start Standard — $19/mo' }).click();
  await expect(page.getByText('Live', { exact: true })).toBeVisible({ timeout: 20_000 });
  await page.route('**/visits?*', (route) => route.fulfill({ json: { visits: null } }));
  await page.goto(`/app/${slug}`);
  await hydrated(page);
  const section = page.getByRole('region', { name: 'Visitors' });
  await section.scrollIntoViewIfNeeded();
  await expect(section).toContainText('Counting starts the next time your site updates');
  await section.getByRole('switch', { name: 'Count visitors' }).click();
  await expect(section).toContainText('Visitors aren’t being counted.');
  await expect(section.getByRole('group', { name: 'Time shown' })).toHaveCount(0);
});

test('an owner whose feed can’t be read isn’t told that nobody visited an episode', async ({ page, feedUrl }) => {
  test.setTimeout(120_000);
  const slug = await createShow(page, feedUrl, `unread-feed-${Date.now()}@example.com`);
  await page.getByRole('button', { name: 'Start Standard — $19/mo' }).click();
  await expect(page.getByText('Live', { exact: true })).toBeVisible({ timeout: 20_000 });

  // The show's feed moves to a port nothing answers on.
  await page.route('**/api/shows/*/draft', (route) =>
    route.continue({ postData: JSON.stringify({ ...route.request().postDataJSON(), rssFeed: 'http://127.0.0.1:1/feed.xml' }) })
  );
  const saved = page.waitForResponse('**/api/shows/*/draft');
  await page.getByLabel('Tagline').fill('Tea, unread.');
  expect((await saved).status()).toBe(204);
  await page.goto(`/app/${slug}`);
  await hydrated(page);
  const section = page.getByRole('region', { name: 'Visitors' });
  await section.scrollIntoViewIfNeeded();
  await expect(section).toContainText('We could not read your feed’s episodes just now.');
  await expect(section).not.toContainText('No episode pages were visited.');
});
