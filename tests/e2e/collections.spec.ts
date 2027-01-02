import { archived, featured } from '../fixture-site/feed/episodes';
import { expect, test } from './fixture';

const { firstTimer, hero, sections } = featured;
const startHere = [firstTimer, sections, hero];

test('a collection lists its episodes in the order the config gives', async ({ page }) => {
  await page.goto('/collections/start-here');

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Start here');
  await expect(page.locator('main')).toContainText('3 episodes · 3 hr 21 min');
  await expect(page.getByRole('heading', { level: 2, name: 'Episodes' })).toBeVisible();
  const titles = page.getByRole('list', { name: 'Episodes' }).getByRole('heading', { level: 3 });
  await expect(titles).toHaveText(startHere.map(({ title }) => title));
  await expect(page.getByRole('navigation', { name: 'Breadcrumb' })).toContainText('Collections');

  await titles.first().getByRole('link').click();
  await expect(page).toHaveURL(firstTimer.path);
});

test('an intro’s headings and lists look like headings and lists', async ({ page }) => {
  await page.goto('/collections/start-here');
  const style = (role: 'heading' | 'list', name?: string) =>
    page
      .locator('main header')
      .getByRole(role, { name })
      .evaluate((element) => {
        const { fontSize, fontWeight, listStyleType, paddingInlineStart } = getComputedStyle(element);
        return { bold: Number(fontWeight) >= 600, bullets: listStyleType, indent: parseFloat(paddingInlineStart), size: parseFloat(fontSize) };
      });

  const list = await style('list');
  expect(list.bullets).toBe('disc');
  expect(list.indent).toBeGreaterThan(0);
  const heading = await style('heading', 'Who it is for');
  expect(heading.bold).toBe(true);
  expect(heading.size).toBeGreaterThan(list.size);
});

test('Play all plays the first episode and queues the rest in order', async ({ page }) => {
  await page.goto('/collections/start-here');
  await page.getByRole('button', { name: 'Play all' }).click();

  await expect(page.locator('.xp-card[data-current]')).toHaveAttribute('data-id', firstTimer.guid);
  expect(
    await page.evaluate(() =>
      JSON.parse(localStorage.getItem('starpod:queue')!).map(({ id }: { id: string }) => id)
    )
  ).toEqual([sections.guid, hero.guid]);

  // At its end the next one plays, and the page's cards follow.
  // (player.spec.ts plays one to its real end.)
  await page.locator('video').evaluate((video) => video.dispatchEvent(new Event('ended')));
  await expect(page.locator('.xp-card[data-current]')).toHaveAttribute('data-id', sections.guid);
});

test('a card plays its own episode', async ({ page }) => {
  await page.goto('/collections/start-here');
  const second = page.locator('.xp-card').nth(1);
  await second.getByRole('button', { name: /^Play/ }).click();
  await expect(second.getByRole('button', { name: /^Pause/ })).toBeVisible();
});

test('an episode without a number is listed and plays without one', async ({ page, request }) => {
  const { guid, title } = archived(3);
  await page.goto('/collections');
  await expect(page.getByRole('link', { name: title })).toBeVisible();
  await expect(page.locator('main')).not.toContainText('undefined');

  await page.goto('/collections/css');
  const card = page.locator(`.xp-card[data-id="${guid}"]`);
  await card.getByRole('button', { name: `Play episode: ${title}` }).click();
  await expect(card.getByRole('button', { name: `Pause episode: ${title}` })).toBeVisible();

  const twin = await (await request.get('/collections/css.html.md')).text();
  expect(twin).toContain(`\n## ${title}\n`);
});

test('the collections page, the nav, home and an episode link to collections', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('region', { name: /All episodes/ }).getByRole('link', { name: 'Collections' }).click();
  await expect(page).toHaveURL('/collections');
  await expect(
    page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Collections' })
  ).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { level: 2 })).toContainText(['Start here', 'CSS']);
  await page.getByRole('link', { name: 'Open Start here' }).click();
  await expect(page).toHaveURL('/collections/start-here');

  await page.goto(hero.path);
  const line = page.getByText('In collections');
  await expect(line).toHaveText('In collections Start here, CSS');
  await expect(line.getByRole('link')).toHaveText(['Start here', 'CSS']);
  await page.goto(firstTimer.path);
  await expect(page.getByText('In the collection')).toContainText('Start here');
  await page.goto(featured.heroNeighbor.path);
  await expect(page.getByText(/^In (the )?collection/)).toHaveCount(0);
});

test('a page rendered on demand links to collections too', async ({ page }) => {
  await page.goto('/no-such-page');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Collections' }).click();
  await expect(page).toHaveURL('/collections');
});

test('a collection without episodes is not published', async ({ request }) => {
  expect((await request.get('/collections/zebras')).status()).toBe(404);
  expect(await (await request.get('/collections.html.md')).text()).not.toContain('Zebras');
});

test('collections have markdown twins, and llms.txt and the sitemap list them', async ({ request }) => {
  const twin = await request.get('/collections/start-here.html.md');
  expect(twin.headers()['content-type']).toContain('text/markdown');
  const markdown = await twin.text();
  expect(markdown).toContain('and [who we are](/about).');
  expect(markdown).not.toContain('<!--');
  const places = startHere.map(({ path }) => markdown.indexOf(`${path}.html.md`));
  expect(places).not.toContain(-1);
  expect(places).toEqual(places.toSorted((a, b) => a - b));

  const llms = await (await request.get('/llms.txt')).text();
  expect(llms).toContain('/collections.html.md');
  expect(llms).toContain('/collections/start-here.html.md): Three episodes to begin with.');
  const sitemap = await (await request.get('/sitemap-0.xml')).text();
  expect(sitemap).toContain('/collections</loc>');
  expect(sitemap).toContain('/collections/css</loc>');
  expect(sitemap).not.toContain('zebras');
});

test('a collection is an ItemList in its structured data', async ({ page }) => {
  await page.goto('/collections/start-here');
  const items = await page.locator('script[type="application/ld+json"]').allTextContents();
  const list = items.map((text) => JSON.parse(text)).find((item) => item['@type'] === 'CollectionPage');
  expect(list.mainEntity).toMatchObject({
    '@type': 'ItemList',
    numberOfItems: 3,
    itemListElement: startHere.map(({ title, path }, index) => ({
      position: index + 1,
      name: title,
      url: expect.stringMatching(new RegExp(`${path}$`))
    }))
  });
});
