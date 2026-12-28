import { expect, test } from '@playwright/test';

const SITE = 'https://starpod.studio';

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
  const own = [...text.matchAll(/\]\((https:\/\/starpod\.studio[^)]+)\)/g)].map(([, url]) => new URL(url).pathname);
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

test('the landing page answers its questions as FAQPage data, from the same list it shows', async ({ request }) => {
  const html = await (await request.get('/')).text();
  const [, json] = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)!;
  const faq = JSON.parse(json)['@graph'].find((item: { '@type': string }) => item['@type'] === 'FAQPage');
  const shown = [...html.matchAll(/<summary[^>]*>\s*([^<]+?)\s*<svg/g)].map(([, q]) => q.replaceAll('&#39;', "'"));
  expect(faq.mainEntity.map((q: { name: string }) => q.name)).toEqual(shown);
  expect(faq.mainEntity[0].acceptedAnswer.text).toBeTruthy();
});

// Vercel redirects a slashed path (the adapter writes the route); the dev
// server only refuses it.
test('each page has one address, and old links redirect', async ({ request }) => {
  expect((await request.get('/guides/', { maxRedirects: 0 })).status()).not.toBe(200);

  const location = async (path: string) => {
    const response = await request.get(path, { maxRedirects: 0 });
    expect(response.status(), path).toBeGreaterThanOrEqual(300);
    expect(response.status(), path).toBeLessThan(400);
    return response.headers().location;
  };
  expect(await location('/pricing')).toBe('/#pricing');
  expect(await location('/docs')).toBe('https://github.com/Skill-Issue-Studios-LLC/starpod#readme');
});

test('guides link each other and the free preview', async ({ request }) => {
  const html = await (await request.get('/guides/podcast-website-builders')).text();
  expect(html).toContain('href="/guides/open-source-podcast-website"');
  expect(html).not.toContain('href="/guides/podcast-website-builders"');
  expect(html).toContain('Preview your show free');
  expect(html).toContain('$19/mo from when you check out to go live');
});

test('the footer links the privacy and terms pages', async ({ request }) => {
  const html = await (await request.get('/')).text();
  expect(html).toContain('href="/privacy"');
  expect(html).toContain('href="/terms"');
});
