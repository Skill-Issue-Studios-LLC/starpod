import { episodes, featured, FEED_ONLY_WORDS, guests, hosts, show } from '../fixture-site/feed/episodes';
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
    const credits = `## Hosts\n\n${hosts.ada.name}, ${guests.jordan.name}\n\n## Guests\n\n- ${guests.priya.name}\n`;

    expect(await (await request.get(`${path}.html.md`)).text()).toContain(credits);
    expect(await (await request.get('/llms-full.txt')).text()).toContain(credits);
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
