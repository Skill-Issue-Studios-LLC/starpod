import { type Page } from '@playwright/test';

import { featured, show } from '../fixture-site/feed/episodes';
import { expect, test } from './fixture';

const { bonus, hero, sections } = featured;

const pathOf = (page: Page) => page.evaluate(() => location.href.slice(location.origin.length));

/** Follow a link to `href` the page's script adds, as a click does. */
async function follow(page: Page, href: string) {
  await page.evaluate((to) => {
    const link = document.createElement('a');
    link.href = to;
    link.textContent = 'by number';
    document.body.append(link);
    link.click();
  }, href);
}

test('a number leads to its episode, with its query and hash', async ({
  page
}) => {
  await page.goto(`/${sections.number}?t=90#transcript`, {
    waitUntil: 'commit'
  });
  await page.waitForURL(`**${sections.path}?t=90#transcript`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(
    sections.title
  );
  await expect(page.getByRole('button', { name: 'Play from 1:30', exact: true })).toBeVisible();
});

test('/Bonus leads to a bonus', async ({ page }) => {
  await page.goto('/Bonus', { waitUntil: 'commit' });
  await page.waitForURL(`**${bonus.path}`);
});

test('Back from an episode opened by its number skips the number', async ({
  page
}) => {
  await page.goto('/about');
  await page.goto(`/${sections.number}`, { waitUntil: 'commit' });
  await page.waitForURL(`**${sections.path}`);
  await page.waitForLoadState();

  await page.goBack();
  await expect.poll(() => pathOf(page)).toBe('/about');
});

test('a link by number inside the site leads to the episode and back', async ({
  page
}) => {
  await page.goto('/about');
  await follow(page, `/${sections.number}?t=90`);
  await page.waitForURL(`**${sections.path}?t=90`);
  await page.waitForLoadState();
  await expect(page.locator('.stage-title')).toHaveText(sections.title);

  await page.goBack();
  await expect.poll(() => pathOf(page)).toBe('/about');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('a number leads to its episode', async ({ page }) => {
    await page.goto(`/${sections.number}`, { waitUntil: 'commit' });
    await page.waitForURL(`**${sections.path}`);
  });
});

test('a number answers with a small page a link preview can read', async ({
  request
}) => {
  const html = await (await request.get(`/${hero.number}`)).text();

  expect(html.length).toBeLessThan(4000);
  expect(html).toMatch(
    new RegExp(`<link rel="canonical" href="https?://[^"/]+${hero.path}">`)
  );
  expect(html).toContain(`${hero.title} - ${show.title}`);
  expect(html).toContain(`content="${hero.art}" property="og:image"`);
});

test("a number's markdown names the episode and points to its full text", async ({
  request
}) => {
  const markdown = await (await request.get(`/${hero.number}.html.md`)).text();
  expect(markdown).toContain(`# Episode ${hero.number}: ${hero.title}`);

  const link = markdown.match(/\[Full markdown\]\((\S+)\)/)![1]!;
  const full = await request.get(new URL(link).pathname);
  expect(await full.text()).toContain('## Transcript');
});
