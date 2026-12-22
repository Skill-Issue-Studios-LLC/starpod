import { expect, test } from '@playwright/test';

const SITE = 'https://starpod.dev';

// What a crawler or an assistant gets, by request rather than by browser.
test('every page in the sitemap loads, names itself and shares an image', async ({ request }) => {
  const sitemap = await (await request.get('/sitemap.xml')).text();
  const paths = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, url]) => new URL(url).pathname);
  expect(paths).toEqual(
    expect.arrayContaining([
      '/',
      '/guides',
      '/guides/podcast-website-builders',
      '/guides/podcast-website-from-rss-feed',
      '/guides/starpod-vs-podview',
      '/guides/starpod-vs-podpage'
    ])
  );

  for (const path of paths) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(200);
    const html = await response.text();
    expect(html).toContain(`<link rel="canonical" href="${new URL(path, SITE)}">`);
    expect(html).toContain(`<meta property="og:image" content="${SITE}/media/og.png">`);
    const [, json] = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)!;
    expect(JSON.parse(json)['@graph'].length).toBeGreaterThan(0);
  }
});

test('llms.txt links only to markdown that exists', async ({ request }) => {
  const text = await (await request.get('/llms.txt')).text();
  const own = [...text.matchAll(/\]\((https:\/\/starpod\.dev[^)]+)\)/g)].map(([, url]) => new URL(url).pathname);
  expect(own.length).toBeGreaterThan(1);

  for (const path of own) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(200);
    expect(await response.text()).toMatch(/^# /);
  }
});

test('robots.txt keeps crawlers out of the app and points to the sitemap', async ({ request }) => {
  const robots = await (await request.get('/robots.txt')).text();
  expect(robots).toContain('Disallow: /app');
  expect(robots).toContain(`Sitemap: ${SITE}/sitemap.xml`);
});
