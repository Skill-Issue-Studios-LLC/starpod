/**
 * The app suite's `test`, with no internet in it:
 *
 * - `feedUrl`: the fixture show's feed (tests/fixture-site), served from a
 *   local port so the app's server can read it. The page at that port's
 *   root is the show's website, which links to the feed.
 * - Browser requests to the fixture show's hosts (its artwork) are answered
 *   from tests/fixture-site/feed/routes.mjs.
 * - The fake host's deployment URL (FAKE_SITE_URL, whiskey.fm by default)
 *   is answered with a stub site that speaks the preview bridge as a
 *   generated site does, so the instant theme preview can be checked.
 *
 * Any other request that leaves the app fails the test.
 */
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import { expect, test as base, type Locator, type Page } from '@playwright/test';

import { respond } from '../../../tests/fixture-site/feed/routes.mjs';
import { previewBridge } from '../../hosted-site/preview-bridge.mjs';

export { expect };

const SITE = new URL(process.env.FAKE_SITE_URL ?? 'https://whiskey.fm').origin;

// A page that runs the bridge every built site carries in its head.
const stubSite = (dashboard: string) => `<!doctype html>
<html><head><title>Preview stub</title><script>${previewBridge(dashboard)}</script></head>
<body style="background: var(--ground, oklch(20% 0 0)); color: var(--ink, oklch(98% 0 0))"><h1>Stub site</h1></body></html>`;

/** Latest sign-in link the fake mailer wrote for an address. */
export const latestLink = (email: string): string | undefined => {
  try {
    return JSON.parse(readFileSync('.data/mail.json', 'utf8'))[email];
  } catch {
    return undefined;
  }
};

/** Islands on the page, and all of them hydrated. */
export async function hydrated(page: Page) {
  await expect(page.locator('astro-island').first()).toBeAttached();
  await expect(page.locator('astro-island[ssr]')).toHaveCount(0);
}

export async function signIn(page: Page, email: string) {
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Email me a link' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  await expect.poll(() => latestLink(email)).toBeTruthy();
  await page.goto(latestLink(email)!);
}

// SHOTS=<dir> saves each state at desktop and phone width, for looking at them.
export const shot = async (page: Page, name: string, target?: Locator) => {
  if (!process.env.SHOTS) return;
  const before = page.viewportSize()!;
  for (const [size, width, height] of [['desktop', 1440, 900], ['phone', 390, 844]] as const) {
    await page.setViewportSize({ width, height });
    await target?.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${process.env.SHOTS}/${name}-${size}.png` });
  }
  await page.setViewportSize(before);
};

/** Takes a new account's show from its feed to the settings page, its first preview built. */
export async function createShow(page: Page, feedUrl: string, email: string) {
  await signIn(page, email);
  return onboard(page, feedUrl);
}

/** The same for an account that is signed in, from the page signing in leads to. */
export async function onboard(page: Page, feedUrl: string) {
  const slug = `errors-${Date.now()}`;
  await hydrated(page);
  await page.getByLabel('Your show’s name or link').fill(feedUrl);
  await page.getByRole('button', { name: 'Find my show' }).click();
  await page.getByLabel('Your site’s address').fill(slug);
  await expect(page.getByText('Available.')).toBeVisible();
  await page.getByRole('button', { name: 'Create my site' }).click();
  await expect(page).toHaveURL(new RegExp(`/app/${slug}$`));
  await hydrated(page);
  await expect(page.getByText('Your site is not live yet')).toBeVisible({ timeout: 15_000 });
  return slug;
}

export const test = base.extend<{ feedUrl: string }>({
  feedUrl: async ({}, use) => {
    const server = createServer((request, response) => {
      if (request.url === '/') {
        response.writeHead(200, { 'content-type': 'text/html' });
        return response.end('<!doctype html><html><head><link rel="alternate" type="application/rss+xml" href="/show.xml"></head></html>');
      }
      const answer = request.url === '/show.xml' ? respond('https://feed.fixture.example/show.xml', undefined) : undefined;
      response.writeHead(answer?.status ?? 404, answer?.headers ?? {});
      response.end(answer?.body ?? '');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    await use(`http://127.0.0.1:${(server.address() as AddressInfo).port}/show.xml`);
    server.closeAllConnections();
    server.close();
  },
  context: async ({ context, baseURL }, use) => {
    const app = new URL(baseURL!).origin;
    const strays: string[] = [];
    await context.route(
      (url) => url.origin !== app,
      (route) => {
        const url = route.request().url();
        if (new URL(url).origin === SITE) {
          return route.fulfill({ contentType: 'text/html', body: stubSite(app) });
        }
        let answer = respond(url, undefined);
        while (answer && answer.status >= 300 && answer.status < 400) {
          answer = respond(answer.headers.location, undefined);
        }
        if (!answer) {
          strays.push(url);
          return route.abort('blockedbyclient');
        }
        return route.fulfill({ status: answer.status, headers: answer.headers, body: answer.body });
      }
    );
    // The dev toolbar sits over the bottom of a phone-sized page, where the publish bar is.
    await context.addInitScript(() => {
      addEventListener('DOMContentLoaded', () => {
        const style = document.createElement('style');
        style.textContent = 'astro-dev-toolbar { display: none !important; }';
        document.head.append(style);
      });
    });
    await use(context);
    expect(strays, 'requests that left the app').toEqual([]);
  }
});
