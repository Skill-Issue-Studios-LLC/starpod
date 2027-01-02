import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import { createClient } from '@libsql/client';

import { respond } from '../../../tests/fixture-site/feed/routes.mjs';
import { createShow, expect, hydrated, shot, test } from './fixture';

/** The fixture show as other podcast hosts serve it. */
async function otherHost(change: (xml: string) => string) {
  const xml = change(String(respond('https://feed.fixture.example/show.xml', undefined)!.body));
  const server = createServer((request, response) => {
    response.writeHead(request.url === '/new.xml' ? 200 : 404, { 'content-type': 'application/rss+xml' });
    response.end(request.url === '/new.xml' ? xml : '');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url: `${origin}/new.xml`, missing: `${origin}/old.xml`, close: () => server.close() };
}

test('a show that moved to another host changes its feed address', async ({ page, feedUrl }) => {
  test.setTimeout(90_000);
  const host = await otherHost((xml) => xml);
  await createShow(page, feedUrl, `move-${Date.now()}@example.com`);

  await page.getByRole('button', { name: 'Change feed address' }).click();
  const field = page.getByLabel('New feed address');
  await expect(field).toBeFocused();
  await field.fill(host.missing);
  await page.getByRole('button', { name: 'Check feed' }).click();
  await expect(page.getByText('Nothing is at that address (404)')).toBeVisible();
  await field.fill(feedUrl);
  await page.getByRole('button', { name: 'Check feed' }).click();
  await expect(page.getByText('That is the address your show already uses.')).toBeVisible();

  await field.fill(host.url);
  await page.getByRole('button', { name: 'Check feed' }).click();
  await expect(page.getByRole('button', { name: 'Use this feed' })).toBeVisible();
  await expect(page.getByText('This feed has a different name')).toHaveCount(0);
  const saved = page.waitForResponse((r) => r.url().endsWith('/draft') && r.ok());
  await page.getByRole('button', { name: 'Use this feed' }).click();
  await expect(page.getByRole('button', { name: 'Change feed address' })).toBeFocused();
  await saved;
  await page.reload();
  await hydrated(page);
  await expect(page.locator('#show').getByText(host.url)).toBeVisible();
  host.close();
});

test('visitors are matched to the new feed’s episodes once it is published, and not before', async ({ page, feedUrl }) => {
  test.setTimeout(120_000);
  const host = await otherHost((xml) => xml.replaceAll('Color Bars and Other Quiet Pictures', 'Renamed Since'));
  const slug = await createShow(page, feedUrl, `visited-${Date.now()}@example.com`);
  await page.getByRole('button', { name: 'Start 14-day free trial' }).click();
  await expect(page.getByText('Live', { exact: true })).toBeVisible({ timeout: 20_000 });
  await page.goto(`/app/${slug}`);
  await hydrated(page);
  const visitors = page.getByRole('region', { name: 'Visitors' });
  await visitors.scrollIntoViewIfNeeded();
  const old = visitors.getByText('Color Bars and Other Quiet Pictures');
  await expect(old).toBeVisible();

  await page.getByRole('button', { name: 'Change feed address' }).click();
  await page.getByLabel('New feed address').fill(host.url);
  await page.getByRole('button', { name: 'Check feed' }).click();
  await page.getByRole('button', { name: 'Use this feed' }).click();
  await expect(page.getByRole('button', { name: 'Change feed address' })).toBeFocused();
  await expect(old).toBeVisible();

  await page.getByRole('button', { name: 'Publish', exact: true }).click();
  await expect(old).toHaveCount(0, { timeout: 30_000 });
  await expect(visitors.getByText('Six Hundred Turns of Talk')).toBeVisible();
  host.close();
});

test('another show’s feed says so, and is not used unless the owner says', async ({ page, feedUrl }) => {
  test.setTimeout(90_000);
  const host = await otherHost((xml) => xml.replace(/<title>[^<]*<\/title>/, '<title>Someone Else’s Show</title>').replace(/<item>[\s\S]*?<\/item>/, ''));
  await createShow(page, feedUrl, `other-${Date.now()}@example.com`);
  await page.getByRole('button', { name: 'Change feed address' }).click();
  await page.getByLabel('New feed address').fill(host.url);
  await shot(page, 'typing', page.getByLabel('New feed address'));
  await page.getByRole('button', { name: 'Check feed' }).click();
  await expect(page.getByRole('heading', { name: 'Someone Else’s Show' })).toBeFocused();
  await expect(page.getByText('This feed has a different name')).toBeVisible();
  await expect(page.getByText('fewer than your current feed')).toBeVisible();
  await shot(page, 'found', page.getByRole('button', { name: 'Use this feed' }));
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.locator('#show').getByText(feedUrl)).toBeVisible();
  await shot(page, 'rest', page.getByRole('button', { name: 'Change feed address' }));
  host.close();
});

test('a feed that answers late leaves focus where the owner is typing', async ({ page, feedUrl }) => {
  test.setTimeout(90_000);
  const host = await otherHost((xml) => xml);
  await createShow(page, feedUrl, `late-${Date.now()}@example.com`);
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/api/shows/*/feed', async (route) => {
    await held;
    await route.continue();
  });
  await page.getByRole('button', { name: 'Change feed address' }).click();
  await page.getByLabel('New feed address').fill(host.url);
  await page.getByRole('button', { name: 'Check feed' }).click();
  await page.getByLabel('Description').focus();
  answer();
  await expect(page.getByRole('button', { name: 'Use this feed' })).toBeVisible();
  await expect(page.getByLabel('Description')).toBeFocused();
  host.close();
});

test('a change whose answer is lost is whole, whatever the page saves after it', async ({ page, feedUrl }) => {
  test.setTimeout(90_000);
  const host = await otherHost((xml) => xml.replace(/<title>[^<]*<\/title>/, '<title>The Fixture Show, Moved</title>'));
  await createShow(page, feedUrl, `lost-${Date.now()}@example.com`);
  await page.route('**/api/shows/*/feed', async (route) => {
    if (route.request().method() !== 'PUT') return route.continue();
    await route.fetch();
    await route.abort();
  });
  await page.getByRole('button', { name: 'Change feed address' }).click();
  await page.getByLabel('New feed address').fill(host.url);
  await page.getByRole('button', { name: 'Check feed' }).click();
  await page.getByRole('button', { name: 'Use this feed' }).click();
  await expect(page.getByText('We could not reach Starpod.')).toBeVisible();
  await page.getByRole('button', { name: 'Back' }).click();
  await page.getByRole('button', { name: 'Cancel' }).click();
  const saved = page.waitForResponse((r) => r.url().endsWith('/draft') && r.ok());
  await page.getByLabel('Tagline').fill('Tea, slowly.');
  await saved;
  await page.reload();
  await hydrated(page);
  await expect(page.getByRole('heading', { name: 'The Fixture Show, Moved', level: 1 })).toBeVisible();
  await expect(page.locator('#show').getByText(host.url)).toBeVisible();
  await expect(page.getByLabel('Tagline')).toHaveValue('Tea, slowly.');
  host.close();
});

test('a feed compared with one that didn’t load says so, and its artwork’s colors are its own', async ({ page, feedUrl }) => {
  test.setTimeout(90_000);
  const artwork = 'https://art.fixture.example/moved.jpg';
  const host = await otherHost((xml) => xml.replaceAll('https://art.fixture.example/show.jpg', artwork));
  const slug = await createShow(page, feedUrl, `unread-${Date.now()}@example.com`);
  const db = createClient({ url: process.env.TURSO_DATABASE_URL ?? 'file:.data/dev.db' });
  await db.execute({ sql: `update show set draft = json_set(draft, '$.rssFeed', ?) where slug = ?`, args: [host.missing, slug] });
  db.close();
  await page.route(/fixture\.example\/.*\.(jpe?g|png|svg|webp)/, (route) => route.abort());
  await page.reload();
  await hydrated(page);
  await page.getByRole('button', { name: 'Change feed address' }).click();
  await page.getByLabel('New feed address').fill(host.url);
  await page.getByRole('button', { name: 'Check feed' }).click();
  await expect(page.getByText('Your current feed’s episodes didn’t load')).toBeVisible();
  await shot(page, 'unread', page.getByRole('button', { name: 'Use this feed' }));
  const sampled = page.waitForRequest((r) => r.url().endsWith(`/artwork?of=${encodeURIComponent(artwork)}`));
  await page.getByRole('button', { name: 'Use this feed' }).click();
  await sampled;
  host.close();
});
