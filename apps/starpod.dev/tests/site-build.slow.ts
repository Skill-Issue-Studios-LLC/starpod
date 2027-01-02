import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

import { afterEach, expect, test, vi } from 'vitest';

import { contactToken } from '../src/server/contact-token';
import { parseEpisodes, parseImages } from '../src/server/feed';
import { hue } from '../src/server/model';
import type { ContactMessage } from '../src/server/platform/types';
import { siteFiles } from '../src/server/site/files';

// The proof that a generated site builds: siteFiles for the fixture show,
// written under .data/ and installed from npm by the template's lockfile, as
// Vercel does, then a real `astro build` with the fixture feed served by MSW.
// It tests the released starpod customers get, not packages/starpod.
// Run: pnpm test:site
const fixture = resolve('../../tests/fixture-site');
const out = resolve('.data/site-build');
const accent = hue(160);
const ART = 'https://art.fixture.example';
const LOGO = `${ART}/episode-plum.png`;
// Storage gives photos as URLs; MSW serves these from the fixture's art.
const PHOTO = `${ART}/grace-host.jpg`;

test('a generated site builds, themed, with the preview bridge', { timeout: 600_000 }, () => {
  // Grace hosted until episode 35, Jane guested on 70, Acme sponsored 70
  // with a logo uploaded to storage, which the build gets as a URL.
  const feed = readFileSync(join(fixture, 'feed/files/feed.xml'), 'utf8');
  const episodes = parseEpisodes(feed);
  const idOf = (number: string) => episodes.find((episode) => episode.number === number)!.id;
  const files = siteFiles(
    { url: 'https://fixture.starpod.studio', contactToken: contactToken('show') },
    {
      blurb: 'A made-up show for testing Starpod.',
      description: 'The fixture show, built by starpod.dev.',
      people: [
        { id: 'ada-host', name: 'Ada Host', bio: 'Hosts the fixture show.', photo: PHOTO, hosting: {}, exceptions: {} },
        {
          id: 'grace-byte',
          name: 'Grace Byte',
          bio: 'Hosted it.',
          photo: `${ART}/person-feed.jpg`,
          hosting: { until: idOf('35') },
          exceptions: {}
        },
        {
          id: 'jane',
          name: 'Jane Guest',
          bio: 'Jane draws maps.',
          photo: null,
          twitter: 'https://x.com/jane',
          exceptions: { [idOf('70')]: 'guest' }
        }
      ],
      sponsors: [
        { id: 'acme', name: 'Acme Hosting', url: 'https://acme.example', logo: LOGO, episodes: [idOf('70')] }
      ],
      platforms: {},
      rssFeed: 'https://feed.fixture.example/show.xml',
      theme: { accent, mode: 'light' },
      analytics: true,
    },
    episodes,
    parseImages(feed)
  );

  rmSync(out, { recursive: true, force: true });
  for (const { file, data } of files) {
    mkdirSync(dirname(join(out, file)), { recursive: true });
    writeFileSync(join(out, file), data);
  }

  execFileSync('pnpm', ['install', '--frozen-lockfile', '--ignore-workspace'], { cwd: out, stdio: 'inherit' });
  const log = execFileSync(process.execPath, [join(out, 'node_modules/astro/bin/astro.mjs'), 'build'], {
    cwd: out,
    encoding: 'utf8',
    env: {
      ...process.env,
      ASTRO_TELEMETRY_DISABLED: '1',
      NODE_OPTIONS: `--import ${pathToFileURL(join(fixture, 'feed/msw.mjs'))}`
    }
  });
  console.log(log.split('\n').slice(-15).join('\n'));

  const statics = join(out, '.vercel/output/static');
  const css = readdirSync(join(statics, '_astro'))
    .filter((name) => name.endsWith('.css'))
    .map((name) => readFileSync(join(statics, '_astro', name), 'utf8'))
    .join('\n');
  // The minifier writes 0.15 as .15. The theme must follow Starpod's own
  // accent so it wins the cascade.
  const themed = css.search(/--accent:\s*oklch\(62% 0?\.15 160\)/);
  console.log(`theme accent at ${themed}, Starpod's at ${css.indexOf('--accent:var(--iris-500)')}`);
  expect(themed).toBeGreaterThan(css.indexOf('--accent:var(--iris-500)'));
  expect(css.indexOf('--accent:var(--iris-500)')).toBeGreaterThan(-1);

  const home = readFileSync(join(statics, 'index.html'), 'utf8');
  expect(home).not.toContain('noindex');
  expect(home).toContain('starpod:theme');
  // Visits are counted. Page speed is not: Vercel charges for it by the project.
  expect(home).toContain('/_vercel/insights/script');
  expect(home).not.toContain('/_vercel/speed-insights');
  // Vercel's image service is asked only for files the site has, and is told
  // to load nothing from elsewhere.
  const { images } = JSON.parse(readFileSync(join(out, '.vercel/output/config.json'), 'utf8'));
  expect(images).toMatchObject({ domains: [], remotePatterns: [] });
  const asked = readdirSync(statics, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.html'))
    .flatMap((name) => [...readFileSync(join(statics, name), 'utf8').matchAll(/_vercel\/image\?url=([^&"\s]+)/g)])
    .map(([, url]) => decodeURIComponent(url!));
  expect(asked.length).toBeGreaterThan(0);
  expect([...new Set(asked)].filter((url) => !existsSync(join(statics, url)))).toEqual([]);
  // The host's photo is one of them.
  expect(home).not.toContain(encodeURIComponent(PHOTO));
  expect(home).not.toContain(PHOTO);

  // Each episode's people and sponsors come from cast.json. (The search
  // dialog on every page lists everyone, so it is left out.)
  const html = (path: string) => readFileSync(join(statics, path, 'index.html'), 'utf8');
  // An episode's number is a redirect to its page.
  const page = (number: string) =>
    html(html(number).match(/content="0;url=([^"]+)"/)![1]!).replace(/<astro-island[^>]*SearchDialog[^>]*>/, '');
  expect(page('70')).toContain('Jane Guest');
  expect(page('70')).toContain('Acme Hosting');
  expect(page('70')).toContain(`src="${LOGO}"`);
  expect(page('20')).toContain('Grace Byte');
  expect(page('20')).not.toContain('Acme Hosting');
  expect(page('40')).not.toContain('Grace Byte');
  // A guest on one episode, with a bio and a link but no photo, has a page.
  expect(page('70')).toContain('href="/people/jane"');
  expect(html('people/jane')).toContain('Jane draws maps.');
  expect(html('people/jane')).toContain('href="https://x.com/jane"');
});

// The site built above, as Vercel runs it: its server function gets the
// form's post, and Studio's own route answers what the function sends on.
type Fetch = (request: Request) => Promise<Response>;
async function siteServer(): Promise<Fetch> {
  const fn = join(out, '.vercel/output/functions/_render.func');
  const { handler } = JSON.parse(readFileSync(join(fn, '.vc-config.json'), 'utf8'));
  const { default: server } = await import(/* @vite-ignore */ pathToFileURL(join(fn, handler)).href);
  return server.fetch;
}

const post = (site: Fetch, message = 'Hello!') => {
  const body = new FormData();
  for (const [name, value] of Object.entries({ name: 'Lee', email: 'lee@example.com', message })) body.set(name, value);
  const origin = 'https://fixture.starpod.studio';
  return site(new Request(`${origin}/api/contact`, { method: 'POST', body, headers: { origin, 'x-real-ip': '203.0.113.7' } }));
};

afterEach(() => vi.unstubAllGlobals());

test('the built site’s contact form reaches the show’s owner through Studio', { timeout: 60_000 }, async () => {
  for (const key of ['VERCEL_TOKEN', 'POLAR_ACCESS_TOKEN', 'RESEND_API_KEY', 'BLOB_READ_WRITE_TOKEN']) delete process.env[key];
  process.env.TURSO_DATABASE_URL = ':memory:';
  const { db } = await import('../src/server/db');
  const { migrate } = await import('drizzle-orm/libsql/migrator');
  await migrate(db, { migrationsFolder: 'drizzle' });
  const t = await import('../src/server/db/schema');
  await db.insert(t.user).values({ id: 'ada', name: 'Ada', email: 'ada@owner.example' });
  const { saveShow } = await import('../src/server/db/store');
  const draft = {
    blurb: '',
    description: '',
    people: [],
    sponsors: [],
    platforms: {},
    rssFeed: 'https://feed.fixture.example/show.xml',
    theme: { accent, mode: 'light' as const },
    analytics: true
  };
  await saveShow({
    id: 'show',
    ownerId: 'ada',
    slug: 'fixture',
    feed: { url: draft.rssFeed, title: 'The Show', description: '', people: [], fingerprint: 'f' },
    draft,
    published: null,
    publication: null,
    projectId: null,
    claimToken: null,
    plan: { state: 'active', subscriptionId: 'sub_1' }
  });
  const { platform } = await import('../src/server/platform');
  const emails: [string, ContactMessage][] = [];
  vi.spyOn(platform.mailer, 'sendContactMessage').mockImplementation(async (...email) => void emails.push(email));
  const { POST: studio } = await import('../src/pages/api/site-contact');
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    expect(url).toBe('https://starpod.studio/api/site-contact');
    return studio({ request: new Request(url, init) } as unknown as Parameters<typeof studio>[0]);
  });

  const site = await siteServer();
  const answer = await post(site);
  expect(await answer.json()).toEqual({ message: 'Thanks! Your message is on its way to the show.' });
  expect(answer.status).toBe(200);
  expect(emails).toEqual([
    ['ada@owner.example', { id: expect.any(String), show: 'The Show', name: 'Lee', replyTo: 'lee@example.com', message: 'Hello!' }]
  ]);

  // Studio's refusals reach the visitor in words, with when to try again.
  for (let n = 0; n < 4; n++) expect((await post(site, `${n}`)).status).toBe(200);
  const refused = await post(site);
  expect(refused.status).toBe(429);
  expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
  expect((await refused.json()).message).toContain('Try again in about');
});

test('the built site says so when Studio is down or answers with a page', async () => {
  const site = await siteServer();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  for (const studio of [async () => Promise.reject(new TypeError('fetch failed')), async () => new Response('<h1>Oops</h1>', { status: 500 })]) {
    vi.stubGlobal('fetch', studio);
    const answer = await post(site);
    expect(answer.status).toBe(502);
    expect(await answer.json()).toMatchObject({ message: expect.stringContaining('Try again in a few minutes'), error: { code: 'delivery_failed' } });
  }
});

test('no file a browser can load holds the site’s contact token', () => {
  const token = contactToken('show');
  const holds = (dir: string) =>
    readdirSync(join(out, dir), { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .filter((path) => readFileSync(path).includes(token));
  expect(holds('.vercel/output/static')).toEqual([]);
  expect(holds('.vercel/output/functions')).not.toEqual([]);
});
