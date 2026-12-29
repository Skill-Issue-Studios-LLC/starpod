import type { APIRequestContext } from '@playwright/test';

import {
  archived,
  episodes,
  featured,
  FEED_ONLY_WORDS,
  guests,
  hosts,
  NOTES_CHAPTERS,
  show
} from '../fixture-site/feed/episodes';
import { expect, test } from './fixture';

test.describe('llms.txt', () => {
  test('includes when-to-use guidance and developer resources', async ({
    request
  }) => {
    const response = await request.get('/llms.txt');
    expect(response.status()).toBe(200);

    const body = await response.text();
    expect(body).toContain('## When To Use This Site');
    expect(body).toContain('## Developer Resources');
    expect(body).toContain('/openapi.json');
    expect(body).toContain(`- [${show.funding.label}](${show.funding.url})`);
  });
});

test.describe('llms-full.txt', () => {
  test("serves every episode as plain text, in the feed's order", async ({
    request
  }) => {
    const response = await request.get('/llms-full.txt');
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toBe(
      'text/plain; charset=utf-8'
    );

    const body = await response.text();
    expect(body).toContain('## When To Use This Site');
    const headings = episodes.map(
      ({ number, title, type }) =>
        `# ${number ? `Episode ${number}: ` : type === 'bonus' ? 'Bonus episode: ' : ''}${title}`
    );
    expect(
      body.split('\n').filter((line) => headings.includes(line))
    ).toEqual(headings);
    expect(body).not.toContain(FEED_ONLY_WORDS);
  });
});

test.describe('markdown twins', () => {
  test('homepage markdown is served at /index.html.md', async ({ request }) => {
    const response = await request.get('/index.html.md');
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toContain('text/markdown');

    const body = await response.text();
    expect(body).toContain('## Latest Episodes');
  });

  test("an episode's own hosts are named, not the show's", async ({ request }) => {
    const { path } = featured.firstTimer;

    for (const url of [`${path}.html.md`, '/llms-full.txt']) {
      const body = await (await request.get(url)).text();
      const from = body.indexOf(`# Episode ${featured.firstTimer.number}:`);
      const credits = body.slice(body.indexOf('## Hosts', from), body.indexOf('## Description', from));

      expect(credits).toContain(hosts.ada.name);
      expect(credits).toContain(guests.jordan.name);
      expect(credits).not.toContain(hosts.grace.name);
      expect(credits.indexOf(guests.priya.name)).toBeGreaterThan(credits.indexOf('## Guests'));
    }
  });

  test('contact markdown is served at /contact.html.md', async ({
    request
  }) => {
    const response = await request.get('/contact.html.md');
    expect(response.status()).toBe(200);
    expect(response.headers()['content-type']).toContain('text/markdown');

    const body = await response.text();
    expect(body).toContain('/api/contact');
  });
});

test.describe('citing an episode', () => {
  const SITE = 'https://fixture.starpod.dev';
  const twin = async (request: APIRequestContext, path: string) =>
    (await request.get(`${path}.html.md`)).text();

  test('names the page a quote should credit', async ({ request }) => {
    const { path } = featured.split;

    expect(await twin(request, path)).toContain(`**Episode page**: ${SITE}${path}`);
  });

  test("links each person who has a page of their own", async ({ request }) => {
    const body = await twin(request, featured.ethics.path);

    expect(body).toContain(`[${guests.casey.name}](${SITE}/people/${guests.casey.id})`);
    expect(body).toContain(`[${hosts.ada.name}](${SITE}/people/${hosts.ada.id})`);
  });

  test("lists the episode's chapters, each linked to its moment", async ({ request }) => {
    const episode = archived(26);
    const body = await twin(request, episode.path);
    const chapters = body.slice(body.indexOf('## Chapters'), body.indexOf('## Audio'));

    for (const [start, title] of NOTES_CHAPTERS) {
      // `&` is escaped, so the title reads as the words it is.
      expect(chapters).toContain(
        `](${SITE}${episode.path}?t=${start}) ${title.replace('&', '\\&')}`
      );
    }
    // The notes no longer repeat the list the chapters came from.
    expect(body.slice(0, body.indexOf('## Chapters'))).not.toContain(
      NOTES_CHAPTERS[1]![1]
    );
  });

  test('times the transcript and links one moment a minute', async ({ request }) => {
    const { path } = featured.split;
    const body = await twin(request, path);
    const transcript = body.slice(body.indexOf('## Transcript'));

    expect(transcript).toContain(`${SITE}${path}?t=`);
    // The first line is spoken at 1:21, so its time links to second 81.
    expect(transcript).toContain(`[00:01:21](${SITE}${path}?t=81)`);
    // The next minute's first line is linked, and no line in between.
    expect(transcript).toContain(`[00:02:03](${SITE}${path}?t=123)`);
    // Every line keeps its time, whether or not it is linked.
    expect(transcript).toContain('[00:01:27] ');
    expect(transcript).not.toContain(`[00:01:27](${SITE}`);
  });

  test('a linked moment opens the episode there', async ({ page, request }) => {
    const { path } = featured.split;
    const body = await twin(request, path);
    const moment = body.match(
      new RegExp(`${SITE.replace(/\./g, '\\.')}${path}\\?t=(\\d+)`)
    )!;

    await page.goto(new URL(moment[0]).pathname + new URL(moment[0]).search);
    await expect(page.getByRole('heading', { level: 1 })).toContainText(
      featured.split.title
    );
    expect(Number(moment[1])).toBeGreaterThan(0);
  });

  test('every page points at its markdown twin', async ({ page, request }) => {
    for (const path of ['/', '/about', '/people', featured.hero.path]) {
      const html = await (await request.get(path)).text();
      const href = html.match(
        /<link rel="alternate" type="text\/markdown"[^>]*href="([^"]+)"/
      )?.[1];

      expect(href, path).toBeTruthy();
      const markdown = await request.get(href!);
      expect(markdown.status(), href).toBe(200);
      expect(markdown.headers()['content-type']).toContain('text/markdown');
    }
    void page;
  });

  test('the home page points at llms.txt', async ({ request }) => {
    const html = await (await request.get('/')).text();

    expect(html).toContain('<link rel="alternate" type="text/plain" title="llms.txt" href="/llms.txt"');
  });
});

test.describe('how to cite', () => {
  test('llms.txt, for-llms and the OpenAPI description all say it', async ({ request }) => {
    for (const path of ['/llms.txt', '/for-llms.html.md']) {
      expect(await (await request.get(path)).text(), path).toContain('## How to Cite');
    }
    const spec = await (await request.get('/openapi.json')).json();
    expect(spec.info.description).toContain('?t=754 opens it at 12:34');
  });

  test('for-llms counts the transcripts the site really serves', async ({ request }) => {
    const guide = await (await request.get('/for-llms.html.md')).text();
    // Every episode in llms-full.txt either links its transcript or says it
    // has none, so the two documents must agree.
    const everything = await (await request.get('/llms-full.txt')).text();
    const served = (everything.match(/\[Full transcript\]/g) ?? []).length;

    expect(guide).not.toContain('many episodes');
    expect(served).toBeGreaterThan(0);
    expect(guide).toContain(
      served === episodes.length
        ? `All ${episodes.length} episodes have a transcript.`
        : `${served} of the ${episodes.length} episodes have a transcript.`
    );
  });
});
