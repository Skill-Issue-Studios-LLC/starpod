import { type Page } from '@playwright/test';

import {
  episodes,
  featured,
  guests,
  hosts,
  show
} from '../fixture-site/feed/episodes';
import { expect, test } from './fixture';

const SITE = 'https://fixture.starpod.dev';

type Item = Record<string, unknown> & { '@type': string };

/** A page's JSON-LD, as a crawler reads it from the HTML it is served. */
async function structuredData(page: Page, path: string): Promise<Array<Item>> {
  const html = await (await page.request.get(path)).text();
  return [
    ...html.matchAll(
      /<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g
    )
  ].map(([, json]) => JSON.parse(json));
}

const ofType = (items: Array<Item>, type: string) =>
  items.filter((item) => item['@type'] === type);

test('a video episode describes its video', async ({ page }) => {
  const { hero } = featured;
  const videos = ofType(await structuredData(page, hero.path), 'VideoObject');

  expect(videos).toHaveLength(1);
  expect(videos[0]).toMatchObject({
    name: hero.title,
    thumbnailUrl: hero.art,
    uploadDate: '2026-11-20T12:00:00.000Z',
    duration: 'PT72M55S'
  });
  expect(videos[0].contentUrl).toMatch(/^https:\/\//);
  expect(videos[0].description).toBeTruthy();
});

test('an audio episode describes no video', async ({ page }) => {
  const items = await structuredData(page, featured.markdownAndFeed.path);

  expect(ofType(items, 'PodcastEpisode')).toHaveLength(1);
  expect(ofType(items, 'VideoObject')).toHaveLength(0);
});

test('the show has one address on every page', async ({ page }) => {
  for (const path of ['/', '/about', featured.hero.path]) {
    const [series] = ofType(await structuredData(page, path), 'PodcastSeries');

    expect(series).toMatchObject({ name: show.title, url: `${SITE}/` });
  }
});

test("the show's artwork URL loads", async ({ page }) => {
  const [series] = ofType(await structuredData(page, '/'), 'PodcastSeries');
  const { pathname, search } = new URL(series.image as string, SITE);
  const image = await page.request.get(pathname + search);

  expect(image.headers()['content-type']).toMatch(/^image\//);
});

test('text reaches crawlers unescaped', async ({ page }) => {
  // Titled "Q&A: <dialog> & Friends".
  const { path, title } = episodes.find(({ number }) => number === 48)!;
  const [episode] = ofType(await structuredData(page, path), 'PodcastEpisode');

  expect(title).toContain('&');
  expect(episode.name).toBe(title);
});

test('episodes belong to the one show, by its id', async ({ page }) => {
  const [series] = ofType(await structuredData(page, '/'), 'PodcastSeries');
  const [episode] = ofType(
    await structuredData(page, featured.hero.path),
    'PodcastEpisode'
  );

  expect(series['@id']).toBe(`${SITE}/#series`);
  expect(series.sameAs).toContain('https://open.spotify.com/show/fixture');
  expect(series.author).toContainEqual({
    '@type': 'Person',
    name: hosts.ada.name,
    sameAs: [
      'https://x.com/example',
      'https://github.com/example',
      'https://example.com/ada'
    ]
  });
  expect(episode.partOfSeries).toMatchObject({ '@id': series['@id'] });
});

test('an episode names its guests and links its transcript', async ({
  page
}) => {
  const { path } = featured.sections;
  const items = await structuredData(page, path);
  const [episode] = ofType(items, 'PodcastEpisode');
  const [transcript] = ofType(items, 'Article');

  expect(episode.contributor).toEqual(
    expect.arrayContaining([
      {
        '@type': 'Person',
        '@id': `${SITE}/people/${guests.casey.id}#person`,
        name: guests.casey.name,
        url: `${SITE}/people/${guests.casey.id}`
      },
      {
        '@type': 'Person',
        '@id': `${SITE}/people/${guests.devon.id}#person`,
        name: guests.devon.name,
        url: `${SITE}/people/${guests.devon.id}`
      }
    ])
  );
  expect(transcript.about).toEqual({ '@id': episode['@id'] });
  expect(transcript).not.toHaveProperty('publisher');
});

test('every page names the show and links its feed', async ({ page }) => {
  await page.goto('/about');

  await expect(page).toHaveTitle(`About - ${show.title}`);
  await expect(
    page.locator('link[rel="alternate"][type="application/rss+xml"]')
  ).toHaveAttribute('href', /\/show\.xml$/);
  const description = await page
    .locator('meta[name="description"]')
    .getAttribute('content');
  expect(description).toContain(hosts.ada.name);
  expect(description!.length).toBeLessThanOrEqual(158);
});

test("a bonus episode's last breadcrumb is its title", async ({ page }) => {
  const { path, title } = featured.bonus;
  const [breadcrumbs] = ofType(
    await structuredData(page, path),
    'BreadcrumbList'
  );
  await page.goto(path);

  await expect(page).toHaveTitle(`${title} - ${show.title} - Bonus episode`);
  expect(
    (breadcrumbs.itemListElement as Array<{ name: string }>).at(-1)?.name
  ).toBe(title);
});

test('the sitemap lists episodes by slug with their dates', async ({
  page
}) => {
  const sitemap = await (await page.request.get('/sitemap-0.xml')).text();
  const { path } = featured.hero;

  expect(sitemap).toContain(
    `<loc>${SITE}${path}</loc><lastmod>2026-11-20T12:00:00.000Z</lastmod>`
  );
  expect(sitemap).not.toMatch(/<loc>[^<]*\/(?:\d+|Bonus)<\/loc>/);
});

test('the show says what the feed says it is, and nothing more', async ({ page }) => {
  const [series] = ofType(await structuredData(page, '/'), 'PodcastSeries');

  expect(series).toMatchObject({
    inLanguage: show.language,
    genre: show.categories
  });
  // The tagline is not a thing the show is about.
  expect(series).not.toHaveProperty('about');
});

test('the site is one website, about the show', async ({ page }) => {
  for (const path of ['/', featured.hero.path]) {
    const items = await structuredData(page, path);
    const [site] = ofType(items, 'WebSite');
    const [series] = ofType(items, 'PodcastSeries');

    expect(site).toMatchObject({
      '@id': `${SITE}/#website`,
      url: `${SITE}/`,
      name: show.title,
      inLanguage: show.language,
      about: { '@id': series['@id'] }
    });
  }
});

test("an episode's audio is audio, so a reader knows what to transcribe", async ({
  page
}) => {
  const [episode] = ofType(
    await structuredData(page, featured.markdownAndFeed.path),
    'PodcastEpisode'
  );

  expect(episode.associatedMedia).toMatchObject({ '@type': 'AudioObject' });
  expect(episode).toHaveProperty('inLanguage', show.language);
});

test('a guest has the same id on their own page and on an episode', async ({
  page
}) => {
  const { path } = featured.ethics;
  const [episode] = ofType(await structuredData(page, path), 'PodcastEpisode');
  const credited = (episode.contributor as Array<{ '@id'?: string; name: string }>).find(
    ({ name }) => name === guests.casey.name
  )!;
  const [profile] = ofType(
    await structuredData(page, new URL(credited['@id']!).pathname),
    'ProfilePage'
  );

  expect(credited['@id']).toBeTruthy();
  expect((profile.mainEntity as { '@id': string })['@id']).toBe(credited['@id']);
});
