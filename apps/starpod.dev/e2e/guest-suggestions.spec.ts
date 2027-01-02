import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { Page } from '@playwright/test';

import { violations } from './axe';
import { createShow, expect, hydrated, test as base } from './fixture';

const item = (n: number, title: string, notes: string, more = '') => `<item><guid>guest-${n}</guid><title>${title}</title>
  <description>${notes}</description><pubDate>${new Date(Date.UTC(2026, 0, n)).toUTCString()}</pubDate>${more}
  <enclosure url="https://media.fixture.example/quiet-5min.mp3?guest=${n}" type="audio/mpeg" length="1"/></item>`;

const tagged = '<podcast:person role="guest">Umar Farouk</podcast:person>';

const FEED = `<?xml version="1.0"?><rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:podcast="https://podcastindex.org/namespace/1.0"><channel>
<title>Slow Tea</title><description>Mo Leaf talks tea.</description><itunes:author>Mo Leaf</itunes:author>
${[
  item(1, 'Clay pots with John Potter', 'We talk to John Potter about kilns.'),
  item(2, 'Steam', 'Mo Leaf is joined by kettle maker Priya Newcomer, who brought three of them.'),
  item(3, 'Water, again', 'John Potter joins us to taste rain.'),
  item(10, 'Glazes with John Potter', 'John Potter paints a pot.'),
  item(4, 'Oolong with Umar Farouk', 'Umar Farouk pours.', tagged),
  item(5, 'Remembering Thomas Lipton', 'A life in tea, and the case of Thomas Lipton’s yacht.'),
  item(6, 'Green tea', 'My guest today is Hana Sato, a grower.'),
  item(7, 'Black tea', 'We sit down with Ruth Adeyemi of the tea board.'),
  item(8, 'White tea (feat. Oscar Lindqvist)', 'Oscar Lindqvist reads the leaves.'),
  item(9, 'Yellow tea', 'Mo chats with Ines Carvalho about patience.')
].join('\n')}
</channel></rss>`;

/** A show whose feed names guests in words. The fixture show's names nobody its rules are sure of. */
const test = base.extend({
  feedUrl: async ({}, use) => {
    const server = createServer((request, response) =>
      response
        .writeHead(200, { 'content-type': 'application/rss+xml' })
        // The show after it moved to another host, and one guest's name was put right.
        .end(request.url === '/moved.xml' ? FEED.replaceAll('Ines Carvalho', 'Inês Carvalhal') : FEED)
    );
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    await use(`http://127.0.0.1:${(server.address() as AddressInfo).port}/tea.xml`);
    server.closeAllConnections();
    server.close();
  }
});

const saved = (page: Page) => expect(page.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();

test('guests the feed names are added or turned down, and both are remembered', async ({ page, feedUrl }) => {
  test.setTimeout(60_000);
  await createShow(page, feedUrl, `guests-${Date.now()}@example.com`);
  const people = page.locator('#people');
  const asked = people.getByRole('group', { name: 'Were these your guests?' });
  const names = asked.locator('ul').first().locator('> li > div:first-child > p');

  // Newest first, five at a time. Not the host, the one an episode is about, nor the one the feed credits.
  await expect(names).toHaveText(['John Potter', 'Ines Carvalho', 'Oscar Lindqvist', 'Ruth Adeyemi', 'Hana Sato']);
  await expect(asked).toContainText('5 of 6');
  const john = asked.getByRole('listitem').filter({ has: page.getByRole('button', { name: 'Add John Potter' }) });
  await expect(john).toContainText('Water, again“John Potter joins us to taste rain.”');
  await expect(john.getByText('Clay pots with John Potter')).toBeHidden();
  await john.getByText('1 more episode').click();
  await expect(john.getByText('Clay pots with John Potter')).toBeVisible();
  expect(await violations(page, '#people')).toEqual([]);

  // By keyboard: focus goes on to the row that takes the answered one's place, or the last.
  await asked.getByRole('button', { name: 'Not a guest: Ines Carvalho' }).press('Enter');
  await expect(names).toHaveText(['John Potter', 'Oscar Lindqvist', 'Ruth Adeyemi', 'Hana Sato', 'Priya Newcomer']);
  await expect(asked.getByRole('listitem').filter({ hasText: 'Oscar Lindqvist' }).first()).toBeFocused();
  if (process.env.SHOTS) {
    for (const colorScheme of ['dark', 'light'] as const) {
      await page.emulateMedia({ colorScheme });
      for (const [size, width, height] of [['desktop', 1440, 1000], ['phone', 390, 844]] as const) {
        await page.setViewportSize({ width, height });
        await asked.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
        await page.waitForTimeout(300);
        await page.screenshot({ path: `${process.env.SHOTS}/${colorScheme}-${size}.png` });
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      }
    }
    await page.setViewportSize({ width: 1280, height: 720 });
  }
  await asked.getByRole('button', { name: 'Add John Potter' }).press('Enter');
  await expect(names).toHaveText(['Oscar Lindqvist', 'Ruth Adeyemi', 'Hana Sato', 'Priya Newcomer']);
  await expect(asked.getByRole('listitem').filter({ hasText: 'Oscar Lindqvist' }).first()).toBeFocused();
  await expect(people.getByRole('status')).toHaveText('John Potter added as a guest on 3 episodes');
  await expect(people.getByRole('link', { name: /John Potter/ })).toContainText('guest on 3');
  await saved(page);

  // Another name for someone just added doesn't bring the suggestion back.
  await people.getByRole('link', { name: /John Potter/ }).click();
  await page.getByLabel('Name', { exact: true }).fill('Johnny P');
  await page.goBack();
  await expect(people.getByRole('link', { name: /Johnny P/ })).toContainText('guest on 3');
  await expect(names).toHaveText(['Oscar Lindqvist', 'Ruth Adeyemi', 'Hana Sato', 'Priya Newcomer']);
  await people.getByRole('link', { name: /Johnny P/ }).click();
  await page.getByLabel('Name', { exact: true }).fill('John Potter');
  await page.goBack();
  await saved(page);

  await page.reload();
  await hydrated(page);
  await expect(names).toHaveText(['Oscar Lindqvist', 'Ruth Adeyemi', 'Hana Sato', 'Priya Newcomer']);
  await expect(people.getByRole('link', { name: /John Potter/ })).toContainText('guest on 3');
  await expect(people.getByRole('link', { name: /Ines Carvalho/ })).toHaveCount(0);

  // The last answered, the list leaves and focus goes to the section's title.
  for (let left = 4; left > 0; left--) await asked.getByRole('button', { name: /^Not a guest/ }).first().press('Enter');
  await expect(asked).toHaveCount(0);
  await expect(people.getByRole('heading', { name: 'People' })).toBeFocused();
});

test('another feed address brings the guests that feed names, and not its show notes', async ({ page, feedUrl }) => {
  test.setTimeout(60_000);
  await createShow(page, feedUrl, `guests-moved-${Date.now()}@example.com`);
  const asked = page.locator('#people').getByRole('group', { name: 'Were these your guests?' });
  await expect(asked.getByRole('button', { name: 'Add Ines Carvalho' })).toBeVisible();

  await page.getByRole('button', { name: 'Change feed address' }).click();
  await page.getByLabel('New feed address').fill(feedUrl.replace('/tea.xml', '/moved.xml'));
  await page.getByRole('button', { name: 'Check feed' }).click();
  const taken = page.waitForResponse((r) => r.url().endsWith('/feed') && r.request().method() === 'PUT');
  await page.getByRole('button', { name: 'Use this feed' }).click();
  await expect(asked.getByRole('button', { name: 'Add Inês Carvalhal' })).toBeVisible();
  await expect(asked.getByRole('button', { name: 'Add Ines Carvalho' })).toHaveCount(0);
  const { episodes } = (await (await taken).json()) as { episodes: object[] };
  expect(episodes.length).toBe(10);
  expect(episodes.filter((episode) => 'notes' in episode)).toEqual([]);
});
