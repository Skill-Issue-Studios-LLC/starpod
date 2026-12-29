import type { Page } from '@playwright/test';

import { show } from '../fixture-site/feed/episodes';
import { expect, test } from './fixture';

test.describe('agent-friendly 404s', () => {
  test('nonexistent paths return a real 404 with the styled page', async ({
    page
  }) => {
    const response = await page.goto('/this-page-does-not-exist');
    expect(response?.status()).toBe(404);
    await expect(
      page.getByRole('link', { name: 'All episodes' })
    ).toBeVisible();
    // It has the feed's words though it never reads the feed.
    await expect(
      page.locator('.rail-follow').getByRole('link', { name: show.funding.label })
    ).toBeVisible();
  });

  test('markdown-accepting agents get a markdown 404 body', async ({
    request
  }) => {
    const response = await request.get('/this-page-does-not-exist', {
      headers: { Accept: 'text/markdown' }
    });

    expect(response.status()).toBe(404);
    expect(response.headers()['content-type']).toContain('text/markdown');
    expect(response.headers()['vary']).toContain('Accept');

    const body = await response.text();
    expect(body).toContain('## Where To Look Next');
    expect(body).toContain('/llms.txt');
    expect(body).toContain('/episodes-index.html.md');
  });

  test('unknown API paths return a structured JSON 404', async ({
    request
  }) => {
    const response = await request.get('/api/this-endpoint-does-not-exist');

    expect(response.status()).toBe(404);
    expect(response.headers()['content-type']).toContain('application/json');

    const body = await response.json();
    expect(body.error.code).toBe('not_found');
    expect(body.error.hint).toContain('/openapi.json');
  });
});

test.describe('the 404 page’s way back', () => {
  const back = (page: Page) => page.getByRole('button', { name: 'Go back' });

  test('is not offered with nowhere to go back to', async ({ context }) => {
    // A link opened in its own tab starts a history of its own.
    const opener = await context.newPage();
    await opener.goto('/');
    const [page] = await Promise.all([
      context.waitForEvent('page'),
      opener.evaluate(() => {
        window.open('/no-such-page', '_blank', 'noopener');
      })
    ]);
    await expect(
      page.getByRole('heading', { name: 'Page not found' })
    ).toBeVisible();
    await expect(back(page)).toBeHidden();
  });

  test('goes back to the page before', async ({ page }) => {
    await page.goto('/about');
    await page.goto('/no-such-page');
    await back(page).click();
    await page.waitForURL('**/about');
  });

  test('is offered again at the next one, reached by links', async ({
    page
  }) => {
    await page.goto('/about');
    for (const path of ['/no-such-page', '/nor-this-one']) {
      await page.evaluate((href) => {
        const link = document.createElement('a');
        link.href = href;
        document.querySelector('main')!.append(link);
        link.click();
      }, path);
      await page.waitForURL(`**${path}`);
      await expect(back(page)).toBeVisible();
    }
  });
});

test('a running site resizes its own images only', async ({ page, request }) => {
  test.skip(!!process.env.E2E_DEV, 'The dev server resizes any image.');
  const ask = async (href: string) =>
    (
      await request.get(`/_image?href=${encodeURIComponent(href)}&w=100&f=webp`)
    ).status();
  expect(await ask('https://elsewhere.fixture.example/a.png')).toBe(403);
  expect(await ask('http://127.0.0.1/a.png')).toBe(403);

  // The ones the 404 page shows are let through to be fetched.
  await page.goto('/this-page-does-not-exist');
  const own = await page
    .locator('img[src*="/_image?href=http"]')
    .evaluateAll((images) =>
      images.map((image) => new URL((image as HTMLImageElement).src).searchParams.get('href')!)
    );
  expect(own.length).toBeGreaterThan(0);
  for (const href of new Set(own)) {
    expect(await ask(href), href).not.toBe(403);
  }
});
