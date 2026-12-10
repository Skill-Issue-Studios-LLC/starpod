/**
 * The app suite's `test`, with no internet in it:
 *
 * - `feedUrl`: the fixture show's feed (tests/fixture-site), served from a
 *   local port so the app's server can read it.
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

import { expect, test as base, type Page } from '@playwright/test';

import { respond } from '../../../tests/fixture-site/feed/routes.mjs';

export { expect };

const SITE = new URL(process.env.FAKE_SITE_URL ?? 'https://whiskey.fm').origin;

// apps/hosted-site/src/middleware.ts's bridge, as a built site runs it.
const stubSite = (dashboard: string) => `<!doctype html>
<html><head><title>Preview stub</title></head>
<body style="background: var(--ground, oklch(20% 0 0))"><h1>Stub site</h1>
<script>
  const origin = ${JSON.stringify(dashboard)};
  addEventListener('message', (event) => {
    if (event.origin !== origin || event.data?.type !== 'starpod:theme') return;
    const style = document.getElementById('starpod-preview-theme') ?? document.createElement('style');
    style.id = 'starpod-preview-theme';
    style.textContent = event.data.css;
    document.head.append(style);
  });
  parent.postMessage({ type: 'starpod:ready' }, origin);
</script></body></html>`;

/** Latest sign-in link the fake mailer wrote for an address. */
const latestLink = (email: string): string | undefined => {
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

export const test = base.extend<{ feedUrl: string }>({
  // eslint-disable-next-line no-empty-pattern
  feedUrl: async ({}, use) => {
    const server = createServer((request, response) => {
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
