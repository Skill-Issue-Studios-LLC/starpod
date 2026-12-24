import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

import type { FrameLocator, Page } from '@playwright/test';

import { AUDIO, featured, show } from '../fixture-site/feed/episodes';
import { expect, test } from './fixture';

const { ethics, longTranscript } = featured;
const embed = (slug: string, query = '') => `/embed?episode=${slug}${query}`;

const player = (page: Page | FrameLocator) => ({
  play: page.getByRole('button', { name: 'Play' }),
  pause: page.getByRole('button', { name: 'Pause' }),
  seek: page.getByRole('slider', { name: 'Seek' }),
  link: page.getByRole('link'),
  words: page.locator('.embed-words')
});

const audioTime = (page: Page | FrameLocator) =>
  page.locator('audio').evaluate((audio: HTMLAudioElement) => audio.currentTime);

/** Press Play, and what the audio's time was until it next stopped by itself. */
async function playThrough(page: Page | FrameLocator) {
  const times = page.locator('audio').evaluate(
    (audio: HTMLAudioElement) =>
      new Promise<Array<number>>((done) => {
        const heard: Array<number> = [];
        audio.addEventListener('timeupdate', () => heard.push(audio.currentTime));
        audio.addEventListener('pause', () => done(heard), { once: true });
      })
  );
  await player(page).play.click();
  return times;
}

// CI's Firefox has no audio output, so an MP3 errors there (player.spec.ts).
// Called where a test starts to listen: what comes before still counts.
const needsAudio = (browserName: string) =>
  test.skip(browserName === 'firefox' && !!process.env.CI, "CI's Firefox has no audio output");

test("a clip plays inside another site's page", async ({ page, baseURL, browserName }) => {
  const media: Array<string> = [];
  page.on('request', (request) => {
    if (request.url().endsWith('.mp3')) {
      media.push(request.url());
    }
  });
  const src = new URL(embed(longTranscript.slug, '&t=60&end=63'), baseURL).href;
  // A real server at another address: Chromium won't let a page Playwright
  // answers itself frame one on localhost.
  const blog = createServer((_, response) =>
    response
      .setHeader('content-type', 'text/html')
      .end(
        `<!doctype html><title>A post</title><iframe src="${src}" title="Clip" width="600" height="280"></iframe>`
      )
  );
  await new Promise<void>((listening) => blog.listen(0, '127.0.0.1', listening));
  const post = `http://127.0.0.1:${(blog.address() as AddressInfo).port}/`;
  try {
    await page.route(post, (route) => route.continue());
    await page.goto(post);
  } finally {
    blog.close();
  }

  const frame = page.frameLocator('iframe');
  const { play, pause, seek, link, words } = player(frame);
  await expect(frame.getByRole('heading')).toHaveText(longTranscript.title);
  await expect(frame.getByText(show.title)).toBeVisible();
  await expect(words).toContainText('Tess Lovelace');
  await expect(words).toContainText('Line 1.');
  await expect(seek).toHaveAttribute('aria-valuetext', '1:00 of 1:03');
  await expect(link).toHaveAttribute('href', `/${longTranscript.slug}?t=60`);
  expect(media, 'media loaded before Play').toEqual([]);

  needsAudio(browserName);
  await play.click();
  await expect(pause).toBeVisible();
  // It stops at the clip's end by itself, and Play starts it again.
  await expect(play).toBeVisible({ timeout: 15_000 });
  await expect(seek).toHaveAttribute('aria-valuetext', '1:03 of 1:03');
  await expect(link).toHaveText('Open at 1:03');
  const again = await playThrough(frame);
  expect(Math.min(...again)).toBeGreaterThanOrEqual(60);
  expect(again.filter((time) => time > 60 && time < 63)).not.toEqual([]);
});

test('a clip that ends after the audio does starts again from its own start', async ({
  page,
  browserName
}) => {
  // The file is five minutes long; the feed says more.
  await page.goto(embed(ethics.slug, '&t=297&end=400'));
  const { play, pause } = player(page);
  await expect(play).toBeEnabled();
  needsAudio(browserName);
  await play.click();
  await expect(pause).toBeVisible();
  await expect
    .poll(() => page.locator('audio').evaluate((audio: HTMLAudioElement) => audio.ended), {
      timeout: 20_000
    })
    .toBe(true);
  const again = await playThrough(page);
  expect(Math.min(...again)).toBeGreaterThanOrEqual(297);
  expect(again.filter((time) => time > 297 && time < 299.5)).not.toEqual([]);
});

// Ads put in when a file is downloaded make it longer than its feed says.
const feedSays = (page: Page, duration: number) =>
  page.route(`**/api/embed/${ethics.slug}.json`, async (route) => {
    const response = await route.fetch();
    await route.fulfill({ json: { ...(await response.json()), duration } });
  });

for (const [query, from, to] of [
  ['&t=250&end=253', '4:10', '4:13'],
  ['&t=198&end=203', '3:18', '3:23']
] as const) {
  test(`${query}, past the feed's 200 seconds, plays as the link says`, async ({
    page,
    browserName
  }) => {
    await feedSays(page, 200);
    await page.goto(embed(ethics.slug, query));
    const { play, seek } = player(page);
    await expect(play).toBeEnabled();
    await expect(seek).toHaveAttribute('aria-valuetext', `${from} of ${to}`);
    needsAudio(browserName);
    await playThrough(page);
    await expect(seek).toHaveAttribute('aria-valuetext', `${to} of ${to}`);
  });
}

test("a time past the feed's length is where the episode opens", async ({ page, browserName }) => {
  await feedSays(page, 200);
  await page.goto(embed(ethics.slug, '&t=250'));
  const { play, seek } = player(page);
  await expect(play).toBeEnabled();
  await expect(seek).toHaveAttribute('aria-valuetext', '4:10');
  needsAudio(browserName);
  await play.click();
  await expect(seek).toHaveAttribute('aria-valuetext', /^4:1\d of 5:00$/);
});

test('it names the speaker of a line in the same words as the last', async ({ page }) => {
  await page.route(`**/api/cues/${ethics.slug}.json`, (route) =>
    route.fulfill({
      json: [
        { s: 10, t: 'Yes.', n: 'Alice', v: 0 },
        { s: 15, t: 'Yes.', n: 'Bob', v: 1 }
      ]
    })
  );
  await page.goto(embed(ethics.slug, '&t=10'));
  const { seek, words } = player(page);
  await expect(words).toHaveText('AliceYes.');
  await seek.focus();
  await page.keyboard.press('ArrowRight');
  await expect(words).toHaveText('BobYes.');
  await expect(words).toHaveAttribute('data-v', '1');
});

test("it wears the site's customCss", async ({ page }) => {
  await page.goto(embed(ethics.slug));
  await expect(page.locator('.embed-art')).toHaveCSS('border-radius', '13px');
});

// The file is five minutes long; the feed says more.
for (const query of ['&t=600', '&t=600&end=660']) {
  test(`${query}, which the audio ends before, plays the episode instead`, async ({
    page,
    browserName
  }) => {
    await page.goto(embed(ethics.slug, query));
    const { play, pause, seek, link } = player(page);
    await expect(play).toBeEnabled();
    needsAudio(browserName);
    await play.click();
    await expect(pause).toBeVisible();
    await expect(seek).toHaveAttribute('aria-valuetext', /^0:0\d of 5:00$/);
    await expect.poll(() => audioTime(page)).toBeGreaterThan(0.1);
    expect(await audioTime(page)).toBeLessThan(10);
    await expect(link).toHaveText(/^Open (?:episode|at 0:0\d)$/);
  });
}

test('a clip shows the end of the audio as its own, when that comes first', async ({
  page,
  browserName
}) => {
  await page.goto(embed(ethics.slug, '&t=290&end=400'));
  const { play, seek } = player(page);
  await expect(play).toBeEnabled();
  needsAudio(browserName);
  await play.click();
  await expect(seek).toHaveAttribute('aria-valuetext', /^4:5\d of 5:00$/);
});

test('the scrubber works by keyboard before and after Play', async ({ page, browserName }) => {
  await page.goto(embed(ethics.slug));
  const { play, pause, seek, link, words } = player(page);
  await expect(link).toHaveText('Open episode');
  await expect(words).toBeHidden();

  await seek.focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowLeft');
  await expect(seek).toHaveAttribute('aria-valuetext', /^0:05 of /);
  await expect(page.locator('audio')).not.toHaveAttribute('src');

  needsAudio(browserName);
  await play.focus();
  await page.keyboard.press('Space');
  await expect(pause).toBeVisible();
  await expect.poll(() => audioTime(page)).toBeGreaterThanOrEqual(5);
  await seek.focus();
  await page.keyboard.press('End');
  // The file is five minutes long, whatever the feed said.
  await expect(seek).toHaveAttribute('aria-valuetext', '5:00 of 5:00');
});

// A lock screen or a media key, which this page has no say in.
test("a seek out of a clip by the system's own controls is the listener's", async ({
  page,
  browserName
}) => {
  await page.goto(embed(longTranscript.slug, '&t=60&end=90'));
  const { play, pause, seek } = player(page);
  await expect(play).toBeEnabled();
  needsAudio(browserName);
  await play.click();
  await expect.poll(() => audioTime(page)).toBeGreaterThan(60);
  await pause.click();
  const audio = page.locator('audio');

  await audio.evaluate((element: HTMLAudioElement) => (element.currentTime = 100));
  await expect(seek).toHaveAttribute('aria-valuetext', '1:30 of 1:30');

  await audio.evaluate((element: HTMLAudioElement) => (element.currentTime = 40));
  await expect(seek).toHaveAttribute('aria-valuetext', '0:40 of 1:30');
  expect(await seek.evaluate((element) => element.style.getPropertyValue('--fill'))).toBe('0%');
  await play.click();
  await expect.poll(() => audioTime(page)).toBeGreaterThan(40.2);
  expect(await audioTime(page)).toBeLessThan(60);
});

test("it leaves the listener's saved places alone", async ({ page, browserName }) => {
  await page.goto('/about');
  const key = `starpod:pos:${ethics.guid}`;
  await page.evaluate((name) => localStorage.setItem(name, '120'), key);
  const before = await page.evaluate(() => JSON.stringify(localStorage));

  await page.goto(embed(ethics.slug, '&t=30'));
  const { play, pause, seek } = player(page);
  await expect(seek).toHaveAttribute('aria-valuetext', /^0:30 of /);
  needsAudio(browserName);
  await play.click();
  await expect.poll(() => audioTime(page)).toBeGreaterThan(30.5);
  await pause.click();
  await expect(play).toBeVisible();
  await page.goto('/about');
  expect(await page.evaluate(() => JSON.stringify(localStorage))).toBe(before);
});

test('an address that names nothing playable says so', async ({ page }) => {
  for (const query of [
    '',
    '?episode=no-such-episode',
    `?episode=${encodeURIComponent('<img src=x onerror=document.title="ran">')}`,
    `?episode=${encodeURIComponent('../palette')}`
  ]) {
    await page.goto(`/embed${query}`);
    await expect(page.getByRole('status')).toHaveText('This episode isn’t available.');
    await expect(player(page).play).toBeDisabled();
    await expect(player(page).link).toHaveAttribute('href', '/');
    await expect(page).toHaveTitle(show.title);
  }
});

test('audio that fails to load can be tried again', async ({ page, browserName }) => {
  let down = true;
  await page.route(AUDIO, (route) => (down ? route.abort() : route.fallback()));
  await page.goto(embed(ethics.slug, '&t=30'));
  const { play, pause } = player(page);
  await play.click();
  await expect(page.getByRole('status')).toContainText('The audio didn’t load.');
  await expect(play).toBeVisible();

  needsAudio(browserName);
  down = false;
  await play.click();
  await expect(pause).toBeVisible();
  await expect(page.getByRole('status')).toBeEmpty();
  await expect.poll(() => audioTime(page)).toBeGreaterThanOrEqual(30);
});

test('it is a few small files, kept out of search', async ({ page, baseURL }) => {
  let bytes = 0;
  const names: Array<string> = [];
  page.on('response', async (response) => {
    const { origin, pathname } = new URL(response.url());
    if (origin === baseURL && !/\.(?:webp|jpg|png)$/.test(pathname)) {
      names.push(pathname);
      bytes += (await response.body()).length;
    }
  });
  await page.goto(embed(ethics.slug), { waitUntil: 'networkidle' });
  await expect(player(page).play).toBeEnabled();
  expect(names.filter((name) => !name.startsWith('/_astro/')).sort()).toEqual([
    `/api/embed/${ethics.slug}.json`,
    '/embed'
  ]);
  // Uncompressed, so well over what a visitor downloads.
  expect(bytes, names.join(', ')).toBeLessThan(25_000);

  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
  const sitemap = await (await page.request.get('/sitemap-0.xml')).text();
  expect(sitemap).not.toContain('/embed');
});

test('it fits the narrowest frame', async ({ page }) => {
  await page.setViewportSize({ width: 300, height: 280 });
  await page.goto(embed(longTranscript.slug, '&t=60&end=90'));
  await expect(player(page).words).toBeVisible();
  const spill = await page.evaluate(() => {
    const { scrollWidth, scrollHeight } = document.documentElement;
    return [scrollWidth - innerWidth, scrollHeight - innerHeight];
  });
  expect(spill).toEqual([0, 0]);
});
