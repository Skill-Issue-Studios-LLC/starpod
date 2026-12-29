import { readFileSync } from 'node:fs';

import type { Page } from '@playwright/test';

import { createShow, expect, test } from './fixture';

type Headers = { source: string; headers: { key: string; value: string }[] }[];
const { headers } = JSON.parse(readFileSync('vercel.json', 'utf8')) as { headers: Headers };
const everyPage = Object.fromEntries(
  headers.find(({ source }) => source === '/(.*)')!.headers.map(({ key, value }) => [key.toLowerCase(), value])
);

/** Sends the pages with the headers Vercel adds, which the dev server doesn't, and lists what they block. */
async function withHeaders(page: Page, baseURL: string) {
  const blocked: string[] = [];
  await page.exposeFunction('reportBlocked', (what: string) => blocked.push(what));
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (event) =>
      (window as unknown as { reportBlocked: (what: string) => void }).reportBlocked(
        `${event.effectiveDirective} ${event.blockedURI} on ${location.pathname}`
      )
    );
  });
  await page.route(`${baseURL}/**`, async (route) => {
    if (route.request().resourceType() !== 'document') return route.fallback();
    const response = await route.fetch({ maxRedirects: 0 });
    await route.fulfill({ response, headers: { ...response.headers(), ...everyPage } });
  });
  return blocked;
}

test('the pages open to anyone work under the security headers, the live demo included', async ({ page, baseURL }) => {
  const blocked = await withHeaders(page, baseURL!);
  for (const path of ['/agents', '/terms', '/sign-in', '/guides/podcast-website-with-transcripts']) {
    const response = await page.goto(path);
    expect(response?.headers()['x-frame-options'], path).toBe('DENY');
  }
  await page.goto('/');
  const demo = page.locator('[data-demo] iframe');
  await expect(demo).toHaveAttribute('data-ready', '', { timeout: 20_000 });
  await expect(page.frameLocator('[data-demo] iframe').getByRole('heading', { name: 'Stub site' })).toBeAttached();
  expect(blocked).toEqual([]);
});

test('so do sign-in, the settings page and its preview', async ({ page, baseURL, feedUrl }) => {
  const blocked = await withHeaders(page, baseURL!);
  await createShow(page, feedUrl, `headers-${Date.now()}@example.com`);
  await expect(page.frameLocator('iframe').first().getByRole('heading', { name: 'Stub site' })).toBeAttached({ timeout: 30_000 });
  expect(blocked).toEqual([]);
});

test('a page may not be framed by another site', async ({ page, baseURL }) => {
  await withHeaders(page, baseURL!);
  await page.route('https://elsewhere.example/', (route) =>
    route.fulfill({ contentType: 'text/html', body: `<iframe src="${baseURL}/sign-in"></iframe>` })
  );
  await page.goto('https://elsewhere.example/');
  await page.waitForLoadState('load');
  await expect(page.frameLocator('iframe').getByLabel('Email')).toHaveCount(0);
});
