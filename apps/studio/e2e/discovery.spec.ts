import { expect, test } from '@playwright/test';

const SITE = 'https://starpod.studio';

// What a crawler or an assistant gets, by request rather than by browser.
test('every page in the sitemap loads, names itself and shares an image', async ({ request }) => {
  const sitemap = await (await request.get('/sitemap.xml')).text();
  const paths = [...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map(([, url]) => new URL(url).pathname);
  expect(paths).toEqual(
    expect.arrayContaining([
      '/',
      '/about',
      '/agents',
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

test('llms.txt links only to pages that exist, and its markdown is markdown', async ({ request }) => {
  const text = await (await request.get('/llms.txt')).text();
  const own = [...text.matchAll(/\]\((https:\/\/starpod\.studio[^)]+)\)/g)].map(([, url]) => new URL(url).pathname);
  expect(own.filter((path) => path.endsWith('.md')).length).toBeGreaterThan(1);

  for (const path of own) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(200);
    if (path.endsWith('.md')) {
      expect(response.headers()['content-type'], path).toContain('text/markdown');
      expect(await response.text(), path).toMatch(/^# /);
    }
  }
});

test('robots.txt keeps crawlers out of the app, lets them at the agent surface, and points to the sitemap', async ({
  request
}) => {
  const robots = await (await request.get('/robots.txt')).text();
  expect(robots).toContain('Disallow: /app');
  expect(robots).toContain('Disallow: /api/');
  // Longer than the Disallow it sits under, so it wins for those paths.
  expect(robots).toContain('Allow: /api/v1');
  expect(robots).toContain('Allow: /mcp');
  expect(robots).toContain(`Sitemap: ${SITE}/sitemap.xml`);
});

test('the agent page names the API and the MCP server, and its examples name this host', async ({ request }) => {
  const html = await (await request.get('/agents')).text();
  expect(html).toContain('<title>Starpod Studio API and MCP server for AI assistants · Starpod</title>');
  expect(html).toContain('>Starpod Studio API and MCP server<');
  expect(html).toContain('>MCP server<');
  expect(html).toContain('>REST API<');
  expect(html).toContain('<link rel="alternate" type="text/markdown" href="/agents.html.md">');
  expect(html).toContain('<link rel="service-desc" type="application/json" href="/openapi.json">');

  // The markdown copy carries the same examples, pointed at the same host.
  const text = await (await request.get('/agents.html.md')).text();
  for (const example of [
    `claude mcp add --transport http starpod ${SITE}/mcp`,
    `curl -X POST ${SITE}/api/v1/sites`,
    `curl ${SITE}/api/v1/site -H 'authorization: Bearer <token>'`,
    'npx starpod new my-podcast'
  ]) {
    expect(text, example).toContain(example);
  }
  // Every setting the API takes is named, so nothing is left to guess.
  const settings = Object.keys(JSON.parse(await (await request.get('/openapi.json')).text()).components.schemas.SettingsPatch.properties);
  for (const setting of settings) expect(text).toContain(`\`${setting}\``);
});

test('llms.txt tells an assistant it can build a site, and how to call it', async ({ request }) => {
  const text = await (await request.get('/llms.txt')).text();
  const [, top] = text.split('## ');
  expect(top).toMatch(/^Create a site for someone/);
  expect(text).toContain(`${SITE}/mcp`);
  expect(text).toContain(`${SITE}/openapi.json`);
  expect(text).toContain('## When to use Starpod');
  expect(text).toContain('## When Starpod is the wrong tool');
});

test('the organization says where to write to it', async ({ request }) => {
  const html = await (await request.get('/')).text();
  const [, json] = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)!;
  const organization = JSON.parse(json)['@graph'].find((item: { '@type': string }) => item['@type'] === 'Organization');
  expect(organization.contactPoint).toMatchObject({ email: 'hello@starpod.studio', contactType: 'customer support' });
  expect(html).toContain('href="mailto:hello@starpod.studio"');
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
  expect(html).toContain('14 days free when you go live, then $19/mo');
});

test('the footer links the privacy and terms pages, and the page for assistants', async ({ request }) => {
  const html = await (await request.get('/')).text();
  expect(html).toContain('href="/privacy"');
  expect(html).toContain('href="/terms"');
  expect(html).toContain('href="/agents"');
});

test('the about page says who makes Starpod, and ties them to the organization', async ({ request }) => {
  const html = await (await request.get('/about')).text();
  expect(html).toContain('<title>About Starpod · Starpod</title>');
  expect(html).toContain('Skill Issue Studios');
  expect(html).toContain('Whiskey Web and Whatnot');
  // The people are linked where the show itself says who they are.
  expect(html).toContain('href="https://whiskey.fm/people/argyleink"');
  expect(html).toContain('href="https://whiskey.fm/people/robbiethewagner"');
  expect(html).toContain('<link rel="alternate" type="text/markdown" href="/about.html.md">');

  const [, json] = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)!;
  const graph = JSON.parse(json)['@graph'] as Record<string, any>[];
  const organization = graph.find((item) => item['@type'] === 'Organization')!;
  expect(organization.name).toBe('Skill Issue Studios');
  expect(organization.contactPoint.email).toBe('hello@starpod.studio');
  expect(organization.member.map((member: { '@id': string }) => member['@id'])).toEqual([
    'https://whiskey.fm/people/argyleink#person',
    'https://whiskey.fm/people/robbiethewagner#person'
  ]);
  expect(graph.filter((item) => item['@type'] === 'Person').map((person) => person.name)).toEqual([
    'Adam Argyle',
    'Robbie Wagner'
  ]);

  // The markdown copy says the same, and llms.txt and the footer link it.
  const markdown = await (await request.get('/about.html.md')).text();
  expect(markdown).toContain('# About Starpod');
  expect(markdown).toContain('[Adam Argyle](https://whiskey.fm/people/argyleink)');
  expect(await (await request.get('/llms.txt')).text()).toContain('/about.html.md');
  expect(html).toContain('href="/about"');
});
