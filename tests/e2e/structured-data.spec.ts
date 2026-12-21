import { type Page } from '@playwright/test';

import { episodes, featured, show } from '../fixture-site/feed/episodes';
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

test("the show's artwork is an absolute URL that loads", async ({ page }) => {
  const [series] = ofType(await structuredData(page, '/'), 'PodcastSeries');
  await page.goto('/');
  const ogImage = await page
    .locator('meta[property="og:image"]')
    .getAttribute('content');

  for (const src of [series.image as string, ogImage!]) {
    const url = new URL(src);
    expect(url.origin).toBe(SITE);
    const image = await page.request.get(url.pathname + url.search);
    expect(image.headers()['content-type']).toMatch(/^image\//);
  }
});

test('text reaches crawlers unescaped', async ({ page }) => {
  // Titled "Q&A: <dialog> & Friends".
  const { path, title } = episodes.find(({ number }) => number === 48)!;
  const [episode] = ofType(await structuredData(page, path), 'PodcastEpisode');

  expect(title).toContain('&');
  expect(episode.name).toBe(title);
});
