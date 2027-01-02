import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import { createClient } from '@libsql/client';

import { createShow, expect, hydrated, test } from './fixture';

test('a feed whose host doesn’t answer doesn’t hold up the settings page', async ({ page, feedUrl }) => {
  test.setTimeout(90_000);
  const stalled = createServer(() => {});
  await new Promise<void>((resolve) => stalled.listen(0, '127.0.0.1', resolve));
  try {
    const slug = await createShow(page, feedUrl, `slow-feed-${Date.now()}@example.com`);

    // The show's feed moves to the host that doesn't answer.
    const rssFeed = `http://127.0.0.1:${(stalled.address() as AddressInfo).port}/feed.xml`;
    const db = createClient({ url: process.env.TURSO_DATABASE_URL ?? 'file:.data/dev.db' });
    await db.execute({ sql: `update show set draft = json_set(draft, '$.rssFeed', ?) where slug = ?`, args: [rssFeed, slug] });
    db.close();
    const saved = page.waitForResponse('**/api/shows/*/draft');
    await page.getByLabel('Tagline').fill('Tea, slowly.');
    expect((await saved).status()).toBe(204);

    const asked = Date.now();
    await page.reload({ waitUntil: 'commit' });
    expect(Date.now() - asked).toBeLessThan(8_000);
    await hydrated(page);
    await expect(page.getByLabel('Tagline')).toHaveValue('Tea, slowly.');
  } finally {
    stalled.closeAllConnections();
    stalled.close();
  }
});
