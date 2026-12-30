import { readFileSync } from 'node:fs';

import type { Page } from '@playwright/test';

import { expect, onboard, signIn, test } from './fixture';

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
  for (const [path, heading] of [
    ['/agents', 'Starpod Studio API and MCP server'],
    ['/terms', 'Terms'],
    ['/sign-in', 'Start your Starpod site'],
    ['/guides/podcast-website-with-transcripts', 'Podcast websites with transcripts that follow along']
  ]) {
    const response = await page.goto(path);
    expect(response?.ok(), path).toBe(true);
    expect(response?.headers(), path).toMatchObject(everyPage);
    await expect(page.getByRole('heading', { level: 1, name: heading, exact: true })).toBeVisible();
  }
  await page.goto('/');
  const demo = page.locator('[data-demo] iframe');
  await expect(demo).toHaveAttribute('data-ready', '', { timeout: 20_000 });
  await expect(page.frameLocator('[data-demo] iframe').getByRole('heading', { name: 'Stub site' })).toBeAttached();
  expect(blocked).toEqual([]);
});

test('so do sign-in, the settings page and its preview', async ({ page, baseURL, feedUrl }) => {
  const blocked = await withHeaders(page, baseURL!);
  await signIn(page, `headers-${Date.now()}@example.com`);
  // A route only sees a navigation's first request, and the sign-in link
  // redirects: onboarding is opened again, by its own address, to get the headers.
  const onboarding = await page.goto(page.url());
  expect(onboarding?.ok()).toBe(true);
  expect(onboarding?.headers()).toMatchObject(everyPage);
  const settings = page.waitForResponse(
    (response) => response.request().resourceType() === 'document' && new URL(response.url()).pathname.startsWith('/app/')
  );
  await onboard(page, feedUrl);
  expect((await settings).headers()).toMatchObject(everyPage);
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
