import { casey as caseyRecord } from '../fixture-site/cast/people';
import { caseyArchive, episodes, featured, guests, hosts, show } from '../fixture-site/feed/episodes';
import { expect, test } from './fixture';

const { ethics, firstTimer, hero, sections } = featured;
const SITE = 'https://fixture.starpod.dev';
const casey = `/people/${guests.casey.id}`;
/** On one episode, tagged in the feed with a photo and a link. */
const feedGuest = '/people/feed-guest';

test('a guest’s name on an episode leads to their page and their episodes', async ({ page }) => {
  await page.goto(sections.path);
  await page.locator('.stage .cast').getByRole('link', { name: guests.casey.name }).click();
  await expect(page).toHaveURL(new RegExp(`${casey}$`), { timeout: 15_000 });

  await expect(page.getByRole('heading', { level: 1 })).toHaveText(guests.casey.name);
  const main = page.locator('#main');
  await expect(main).toContainText('Guest · 3 episodes · since 2025');
  await expect(main).toContainText(caseyRecord.bio);
  await expect(main.getByRole('link', { name: 'example.com' })).toHaveAttribute(
    'href',
    caseyRecord.url
  );
  await expect(main.locator('.xp-title')).toHaveText([
    sections.title,
    ethics.title,
    caseyArchive.title
  ]);

  await main.getByRole('link', { name: ethics.title }).click();
  await expect(page).toHaveURL(new RegExp(`${ethics.path}$`), { timeout: 15_000 });
});

test('the home page, search and About lead to a person’s page when they have one', async ({
  page
}) => {
  await page.goto('/about');
  await expect(
    page.getByRole('link', { name: new RegExp(`^All \\d+ episodes with ${hosts.ada.name}`) })
  ).toHaveAttribute('href', `/people/${hosts.ada.id}`);

  const found = await (await page.request.get('/api/palette-people.json')).json();
  const hrefOf = (id: string) => found.find(({ value }: { value: string }) => value === id).href;
  expect(hrefOf(guests.casey.id)).toBe(casey);
  expect(hrefOf(guests.priya.id)).toBe(`/#guest=${guests.priya.id}`);

  await page.goto('/');
  await page.locator('.xp-hero-people').getByRole('link', { name: 'Feed Guest' }).click();
  await expect(page).toHaveURL(new RegExp(`${feedGuest}$`), { timeout: 15_000 });
});

test('a row plays its episode, and its time plays from the guest’s first words', async ({ page }) => {
  await page.goto(casey);
  await page
    .getByRole('button', { name: `Play episode ${ethics.number}: ${ethics.title}` })
    .click();
  await expect(page.locator('.dock-controls')).toContainText(ethics.title);

  // The video last: a page left with its segments still loading can keep the
  // next from finishing its own load in Playwright's Firefox.
  await page.goto(feedGuest);
  const row = page.locator('.xp-card');
  await expect(row).toHaveCount(1);

  await row.getByRole('button', { name: /^First speaks 00:00:25/ }).click();
  await expect(page.locator('.dock-controls')).toContainText(hero.title);
  await expect(row).toHaveAttribute('data-current', '');
  await expect
    .poll(() => page.locator('video').evaluate((video: HTMLVideoElement) => video.currentTime))
    .toBeGreaterThanOrEqual(25);
  await expect(page).toHaveURL(new RegExp(`${feedGuest}$`));
});

test('a row’s time is easy to press on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(feedGuest);
  const time = page.getByRole('button', { name: /^First speaks/ });
  await time.scrollIntoViewIfNeeded();

  const reach = await time.evaluate((button) => {
    const { left, right, top, bottom } = button.getBoundingClientRect();
    const x = (left + right) / 2;
    let up = top;
    let down = bottom;
    while (document.elementFromPoint(x, up - 1) === button) up--;
    while (document.elementFromPoint(x, down + 1) === button) down++;
    return { height: down - up, title: button.closest('.xp-text')!.querySelector('a')!.getBoundingClientRect().top - down };
  });
  expect(reach.height).toBeGreaterThanOrEqual(40);
  expect(reach.title, 'the title keeps its own clicks').toBeGreaterThanOrEqual(-1);
});

test('a host’s page lists their latest and links on to the rest', async ({ page }) => {
  await page.goto(`/people/${hosts.ada.id}`);
  await expect(page.locator('.xp-card')).toHaveCount(12);
  await expect(
    page.getByRole('link', { name: new RegExp(`^All \\d+ episodes with ${hosts.ada.name}`) })
  ).toHaveAttribute('href', `/#guest=${hosts.ada.id}`);
});

test('someone the show knows only by name, on one episode, has no page', async ({ page }) => {
  const { id, name } = guests.priya;
  expect((await page.request.get(`/people/${id}`)).status()).toBe(404);

  await page.goto(firstTimer.path);
  await expect(
    page.locator('.stage .cast').getByRole('link', { name })
  ).toHaveAttribute('href', `/#guest=${id}`);
});

test('/people lists everyone with a page', async ({ page }) => {
  await page.goto(casey);
  await page.locator('.crumbs').getByRole('link', { name: 'People' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('People', { timeout: 15_000 });

  const main = page.locator('#main');
  await expect(main.getByRole('link', { name: hosts.ada.name })).toBeVisible();
  await expect(main.getByRole('link', { name: guests.casey.name })).toHaveAttribute('href', casey);
  await expect(main.getByRole('link', { name: guests.priya.name })).toHaveCount(0);
});

test('crawlers get a person, a sitemap entry and markdown', async ({ page }) => {
  const read = async (path: string) => (await page.request.get(path)).text();
  const jsonLd = async (path: string) =>
    [
      ...(await read(path)).matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)
    ].map(([, json]) => JSON.parse(json!));

  const profile = (await jsonLd(casey)).find((item) => item['@type'] === 'ProfilePage');
  expect(profile.mainEntity).toMatchObject({
    '@type': 'Person',
    '@id': `${SITE}${casey}#person`,
    name: guests.casey.name,
    description: caseyRecord.bio,
    sameAs: [caseyRecord.url]
  });
  const image = await page.request.get(new URL(profile.mainEntity.image).pathname);
  expect(image.headers()['content-type']).toMatch(/^image\//);

  const sitemap = await read('/sitemap-0.xml');
  expect(sitemap).toContain(`<loc>${SITE}${casey}</loc>`);
  expect(sitemap).toContain(`<loc>${SITE}/people</loc>`);

  expect(await read('/llms.txt')).toContain(`(${SITE}/people.html.md)`);
  const index = await read('/people.html.md');
  expect(index).toContain(`[${guests.casey.name}](${SITE}${casey}.html.md): Guest · 3 episodes`);
  const twin = await read(`${casey}.html.md`);
  expect(twin).toContain(`is a guest on 3 episodes of ${show.title}`);
  expect(twin).toContain(`${SITE}${caseyArchive.path}.html.md`);
  // A host's twin has every episode, though the page shows the latest.
  const host = await read(`/people/${hosts.ada.id}.html.md`);
  expect(host.match(/^- \[.*\.html\.md\)/gm)!.length).toBeGreaterThan(episodes.length / 2);
});
