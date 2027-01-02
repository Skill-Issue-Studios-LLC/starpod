// The public preview at /preview: what a podcaster with no account sees, what
// it costs us, and what it refuses.
import { createClient } from '@libsql/client';
import type { Page } from '@playwright/test';

import { readJson } from '../src/server/platform/fake/files';
import { violations } from './axe';
import { expect, hydrated, shot, test } from './fixture';

type FakeHosting = { projects: Record<string, string>; deployments: Record<string, unknown> };
const hosting = () => readJson<FakeHosting>('.data/fake-hosting.json', { projects: {}, deployments: {} });

/**
 * Off Vercel every caller shares one keyed address, so the visitor counts are
 * the whole suite's. A test that fills them puts them back.
 */
async function forgetLookups() {
  const db = createClient({ url: process.env.TURSO_DATABASE_URL ?? 'file:.data/dev.db' });
  await db.execute("delete from rate_limit where key = 'peek' or key like 'peek:%'");
  db.close();
}

const field = (page: Page) => page.getByLabel('See your show as a Starpod site');

test('a podcaster sees their show, changes its colors and is handed to sign-in', async ({ page, feedUrl }) => {
  const before = hosting();
  await page.goto('/preview');
  await hydrated(page);

  await expect(field(page)).toBeFocused();
  await shot(page, 'preview-1-ask');

  await field(page).fill(feedUrl);
  await page.keyboard.press('Enter');

  // The result names the show and takes the screen reader to it.
  const heading = page.getByRole('heading', { name: 'The Fixture Show, on Starpod' });
  await expect(heading).toBeVisible();
  await expect(heading).toBeFocused();

  // It opens on the first color the picker offers, marked as chosen.
  const chosen = page.getByRole('radio', { name: 'Iris' });
  await expect(chosen).toBeChecked();
  expect(await chosen.evaluate((el) => getComputedStyle(el).boxShadow)).toContain('oklch(0.975');

  const site = page.locator('[data-site-preview]');
  await expect(site.getByText('The Fixture Show').first()).toBeVisible();
  await expect(site.getByRole('listitem')).not.toHaveCount(0);
  await shot(page, 'preview-2-found');

  // The colors change in the browser, with no request and no reload.
  const accentOf = () => site.evaluate((el) => getComputedStyle(el).getPropertyValue('--accent').trim());
  const iris = await accentOf();
  await page.getByRole('radio', { name: 'Mint' }).check();
  await expect.poll(accentOf).not.toBe(iris);
  await expect(page).toHaveURL(/accent=165/);

  await page.getByRole('radio', { name: /^Light/ }).check();
  await expect(site).toHaveAttribute('style', /color-scheme: *light/);
  await shot(page, 'preview-3-mint-light');

  await page.getByRole('radio', { name: 'Amber' }).check();
  await page.getByRole('radio', { name: /^Dark/ }).check();
  await expect(site).toHaveAttribute('style', /color-scheme: *dark/);
  await shot(page, 'preview-4-amber-dark');

  // It says plainly what it is, and what the real site adds.
  await expect(page.getByRole('heading', { name: 'This is a simplified preview' })).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'transcript that lights up line by line' })).toBeVisible();

  // Nothing was built and no project was made on the way here.
  expect(hosting()).toEqual(before);

  // The next step carries the show and the colors into sign-in.
  await page.getByRole('link', { name: 'Build this site for real' }).click();
  await expect(page).toHaveURL(/\/sign-in\?next=/);
  const next = new URL(page.url()).searchParams.get('next')!;
  expect(next).toContain('/app/new');
  const carried = new URL(next, 'https://starpod.studio').searchParams;
  expect(carried.get('show')).toBe(feedUrl);
  expect(carried.get('accent')).toBe('70');
  expect(carried.get('mode')).toBe('dark');
});

test('a preview keeps a show out of search results, and a bare page does not', async ({ page, feedUrl }) => {
  await page.goto('/preview');
  await hydrated(page);
  const robots = () => page.locator('meta[name="robots"]').getAttribute('content');
  expect(await robots()).toBe('index,follow');

  await field(page).fill(feedUrl);
  await page.keyboard.press('Enter');
  await expect(page.getByRole('heading', { name: 'The Fixture Show, on Starpod' })).toBeVisible();
  expect(await robots()).toBe('noindex');
});

test('a link to a preview opens on the show, under the same caps', async ({ page, feedUrl }) => {
  await page.goto(`/preview?show=${encodeURIComponent(feedUrl)}&accent=70&mode=dark`);
  await hydrated(page);
  await expect(page.getByRole('heading', { name: 'The Fixture Show, on Starpod' })).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Amber' })).toBeChecked();
  await expect(page.locator('[data-site-preview]')).toHaveAttribute('style', /color-scheme: *dark/);
});

test('a feed that cannot be read says so on the field, which keeps focus', async ({ page, feedUrl }) => {
  await page.goto('/preview');
  await hydrated(page);
  await field(page).fill(feedUrl.replace('show.xml', 'nothing.xml'));
  await page.keyboard.press('Enter');
  await expect(field(page)).toHaveAccessibleDescription(/Nothing is at that address/);
  await expect(field(page)).toBeFocused();
  await expect(field(page)).toHaveAttribute('aria-invalid', 'true');
  await shot(page, 'preview-5-unreadable');
});

test('too many lookups from one address are refused, and said in words', async ({ page, feedUrl }) => {
  // The tests before this one spent some of the address's allowance.
  await forgetLookups();
  try {
    // Asking over and over reaches a cap: which number it is lives in
    // limits.ts, so the test only insists there is one, and soon.
    let refused;
    for (let n = 0; n < 40 && !refused; n++) {
      const answer = await page.request.get(`/api/preview?show=${encodeURIComponent(feedUrl)}`);
      if (answer.status() === 429) refused = answer;
      else expect(answer.status()).toBe(200);
    }
    expect(refused, 'a lookup was refused before the fortieth try').toBeTruthy();
    expect(Number(refused!.headers()['retry-after'])).toBeGreaterThan(0);
    expect(refused!.headers()['cache-control']).toBe('no-store');

    await page.goto('/preview');
    await hydrated(page);
    await field(page).fill(feedUrl);
    await page.keyboard.press('Enter');
    await expect(field(page)).toHaveAccessibleDescription(/Too many shows have been looked up from this address/);
    await shot(page, 'preview-6-too-many');
  } finally {
    await forgetLookups();
  }
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the whole flow fits, by touch', async ({ page, feedUrl }) => {
    await page.goto('/preview');
    await hydrated(page);
    await field(page).fill(feedUrl);
    await page.getByRole('button', { name: 'Show me my site' }).click();
    await expect(page.getByRole('heading', { name: 'The Fixture Show, on Starpod' })).toBeVisible();
    await page.getByRole('radio', { name: 'Coral' }).check();
    await expect(page.locator('[data-site-preview]')).toHaveAttribute('style', /--accent: *oklch\([^)]*35/);
    await expect(page.getByRole('link', { name: 'Build this site for real' })).toBeVisible();
  });
});

test.describe('accessibility', () => {
  for (const [name, width, height] of [
    ['on a desktop', 1440, 900],
    ['on a phone', 390, 844]
  ] as const) {
    test(`the preview has no accessibility violations ${name}`, async ({ page, feedUrl }) => {
      await page.setViewportSize({ width, height });
      await page.goto('/preview');
      await hydrated(page);
      expect(await violations(page), 'the empty page').toEqual([]);

      await field(page).fill(feedUrl);
      await page.keyboard.press('Enter');
      await expect(page.getByRole('heading', { name: 'The Fixture Show, on Starpod' })).toBeVisible();
      expect(await violations(page), 'with a show on it').toEqual([]);

      await page.getByRole('radio', { name: /^Light/ }).check();
      expect(await violations(page), 'in light').toEqual([]);
    });
  }

  test('the colors can be chosen with the keyboard alone', async ({ page, feedUrl }) => {
    await page.goto(`/preview?show=${encodeURIComponent(feedUrl)}`);
    await hydrated(page);
    await expect(page.getByRole('heading', { name: 'The Fixture Show, on Starpod' })).toBeVisible();

    // Arrow keys move within a radio group, as a screen reader expects.
    await page.getByRole('radio', { name: 'Iris' }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByRole('radio', { name: 'Sky' })).toBeChecked();
    await expect(page).toHaveURL(/accent=235/);

    await page.getByRole('radio', { name: /^Match the device/ }).focus();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('radio', { name: /^Light/ })).toBeChecked();
    await expect(page.locator('[data-site-preview]')).toHaveAttribute('style', /color-scheme: *light/);
  });
});
