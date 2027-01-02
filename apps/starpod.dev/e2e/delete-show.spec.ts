import { readFileSync } from 'node:fs';

import type { Page } from '@playwright/test';

import { violations } from './axe';
import { expect, hydrated, signIn, test } from './fixture';

const projects = (): Record<string, string> => JSON.parse(readFileSync('.data/fake-hosting.json', 'utf8')).projects;

async function shot(page: Page, name: string) {
  if (!process.env.SHOTS) return;
  const section = page.locator('#delete');
  if (await section.count()) await section.scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
}

/** Makes the fixture show at `slug`, from /app/new, and waits for its first preview. */
async function create(page: Page, feedUrl: string, slug: string) {
  await hydrated(page);
  await page.getByLabel('Your show’s name or link').fill(feedUrl);
  await page.getByRole('button', { name: 'Find my show' }).click();
  await page.getByLabel('Your site’s address').fill(slug);
  await expect(page.getByText('Available.')).toBeVisible();
  await page.getByRole('button', { name: 'Create my site' }).click();
  await expect(page).toHaveURL(new RegExp(`/app/${slug}$`));
  await hydrated(page);
  await expect(page.getByText('Your site is not live yet')).toBeVisible({ timeout: 15_000 });
}

test('an owner deletes a show by typing its address, but not while subscribed', async ({ page, feedUrl }) => {
  test.setTimeout(120_000);
  const slug = `fixture-delete-${Date.now()}`;
  await signIn(page, `delete-${Date.now()}@example.com`);
  await create(page, feedUrl, slug);
  expect(projects()).toHaveProperty(slug);

  // Asked for, thought better of: nothing happens.
  const section = page.locator('#delete');
  await shot(page, 'delete-1-asked');
  await section.getByRole('button', { name: 'Delete this show…' }).click();
  const address = section.getByLabel(`Type ${slug} to delete this show for good.`);
  await expect(address).toBeFocused();
  await section.getByRole('button', { name: 'Keep it' }).click();
  await expect(address).toHaveCount(0);

  // Only the show's own address unlocks the button.
  await section.getByRole('button', { name: 'Delete this show…' }).click();
  const confirm = section.getByRole('button', { name: 'Delete for good' });
  await expect(confirm).toBeDisabled();
  // Not under the publish bar.
  await expect(confirm).toBeInViewport({ ratio: 1 });
  await address.fill('some-other-show');
  await expect(confirm).toBeDisabled();
  await address.fill(slug);
  await expect(confirm).toBeEnabled();
  await shot(page, 'delete-2-confirm');
  // Someone else's by now, or gone: nobody is told that it was deleted.
  await page.route('**/api/shows/*', (route) => route.fulfill({ status: 404, json: { error: 'No such show.' } }), { times: 1 });
  const left = page.waitForRequest((request) => new URL(request.url()).pathname === '/app');
  await confirm.click();
  expect(new URL((await left).url()).search).toBe('');
  // The list sends an owner with one show on to it.
  await expect(section.getByRole('button', { name: 'Delete this show…' })).toBeVisible();
  await hydrated(page);
  await section.getByRole('button', { name: 'Delete this show…' }).click();
  await address.fill(slug);
  await confirm.click();

  // It was the only one, so the owner is back where a show is made, and told.
  await expect(page).toHaveURL(/\/app\/new\?deleted$/);
  await expect(page.getByRole('status')).toContainText('Your show is deleted.');
  await shot(page, 'delete-3-deleted');
  expect(projects()).not.toHaveProperty(slug);
  expect((await page.goto(`/app/${slug}`))?.status()).toBe(404);

  expect(await (await page.request.get(`/api/slugs/${slug}`)).json()).toMatchObject({ available: false });

  // Subscribed, a show can't be deleted.
  const next = `${slug}-next`;
  await page.goto('/app/new');
  await create(page, feedUrl, next);
  await page.getByRole('button', { name: 'Start Standard — $19/mo' }).click();
  await expect(page.getByText('Live', { exact: true })).toBeVisible({ timeout: 15_000 });
  await hydrated(page);
  await expect(section.getByText('Cancel Standard first.')).toBeVisible();
  await expect(section.getByRole('button')).toHaveCount(0);
  await shot(page, 'delete-4-subscribed');
  expect(await violations(page)).toEqual([]);
  const billing = (await section.getByRole('link', { name: 'billing portal' }).getAttribute('href'))!;
  const refused = await page.request.delete(billing.replace(/\/billing$/, ''), {
    data: { confirm: next },
    headers: { origin: new URL(page.url()).origin }
  });
  expect(refused.status()).toBe(409);
  expect(projects()).toHaveProperty(next);
});

test('a deletion whose answer is lost isn’t said to have failed', async ({ page, feedUrl }) => {
  test.setTimeout(90_000);
  const slug = `fixture-unsure-${Date.now()}`;
  await signIn(page, `unsure-${Date.now()}@example.com`);
  await create(page, feedUrl, slug);
  const section = page.locator('#delete');
  await section.getByRole('button', { name: 'Delete this show…' }).click();
  await section.getByLabel(`Type ${slug} to delete this show for good.`).fill(slug);
  await page.route(
    '**/api/shows/*',
    async (route) => {
      expect((await route.fetch()).status()).toBe(204);
      await route.abort();
    },
    { times: 1 }
  );
  await section.getByRole('button', { name: 'Delete for good' }).click();
  await expect(section.getByRole('alert')).toHaveText('We didn’t hear back, so the show may be deleted already. Reload the page to check.');
  expect((await page.reload())?.status()).toBe(404);
});
