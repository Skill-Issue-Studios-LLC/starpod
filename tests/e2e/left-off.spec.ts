import type { Page } from '@playwright/test';

import { featured, type Episode } from '../fixture-site/feed/episodes';
import { expect, test } from './fixture';

const { ethics, markdownAndFeed, sections } = featured;

const HOUR = 60 * 60 * 1000;

const playhead = (page: Page) =>
  page.evaluate(() => document.querySelector<HTMLVideoElement>('video.starpod-media')?.currentTime ?? -1);
const playing = (page: Page) =>
  page.evaluate(() => document.documentElement.dataset.playing === 'true');
/** CI's Firefox can't play an episode's audio: player.spec.ts says why. */
const noAudioOutput = (browserName: string) => browserName === 'firefox' && !!process.env.CI;
const passage = (page: Page) => page.getByRole('group', { name: 'Where you left off' });
const actions = (page: Page) => page.locator('.stage-actions');

/** Leave `episode` at `seconds`, last heard `ago` milliseconds ago. */
async function leave(page: Page, episode: Episode, seconds: number, ago: number) {
  const html = await (await page.request.get(episode.path)).text();
  const id = /data-episode-id="([^"]+)"/.exec(html)![1]!;
  await page.goto('/about');
  await page.evaluate(
    ([key, place, since]) => {
      localStorage.setItem(`starpod:pos:${key}`, String(place));
      localStorage.setItem(`starpod:heard:${key}`, `${place}@${Date.now() - since}`);
    },
    [id, seconds, ago] as const
  );
}

test('after a break, the last words heard are there', async ({ page }) => {
  await leave(page, markdownAndFeed, 212, 20 * HOUR);
  await page.goto(markdownAndFeed.path);
  await expect(passage(page)).toContainText('Where you left off · 3:25 · Ada Lovelace');
  await expect(passage(page)).toContainText('Line 21. Every word of this conversation is made up');
  await expect(passage(page)).not.toContainText('Line 22.');
  expect(await playing(page)).toBe(false);
});

test('Pick up here plays from the start of those words', async ({ page, browserName }) => {
  test.skip(noAudioOutput(browserName), "CI's Firefox has no audio output");
  await leave(page, markdownAndFeed, 212, 20 * HOUR);
  await page.goto(markdownAndFeed.path);
  await passage(page).getByRole('button', { name: 'Pick up here' }).click();
  await expect.poll(() => playing(page)).toBe(true);
  await expect.poll(() => playhead(page)).toBeGreaterThanOrEqual(205);
  expect(await playhead(page)).toBeLessThan(211);
  await expect(passage(page)).toBeHidden();
  await expect(page.locator('.script-line[data-d="0"]')).toContainText('Line 21.');
  await expect(actions(page).getByRole('button', { name: 'Pause' })).toBeFocused();
});

// Safari plays nothing that is asked for later than the tap.
test('Pick up here asks for playback within the tap, on a page that has loaded no audio', async ({ page }) => {
  await page.addInitScript(() => {
    const asked: Array<string | undefined> = [];
    Object.assign(window, { asked });
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      asked.push(window.event?.type);
      return play.call(this);
    };
  });
  await leave(page, markdownAndFeed, 212, 20 * HOUR);
  await page.goto(markdownAndFeed.path);
  await passage(page).getByRole('button', { name: 'Pick up here' }).click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { asked: Array<string> }).asked[0]))
    .toBe('click');
});

test('Start over plays from the beginning', async ({ page, browserName }) => {
  test.skip(noAudioOutput(browserName), "CI's Firefox has no audio output");
  await leave(page, markdownAndFeed, 212, 20 * HOUR);
  await page.goto(markdownAndFeed.path);
  await passage(page).getByRole('button', { name: 'Start over' }).click();
  await expect.poll(() => playing(page)).toBe(true);
  await expect.poll(() => playhead(page)).toBeGreaterThan(0);
  expect(await playhead(page)).toBeLessThan(30);
});

test('Play resumes exactly where it did', async ({ page, browserName }) => {
  test.skip(noAudioOutput(browserName), "CI's Firefox has no audio output");
  await leave(page, markdownAndFeed, 212, 20 * HOUR);
  await page.goto(markdownAndFeed.path);
  await expect(passage(page)).toBeVisible();
  await actions(page).getByRole('button', { name: 'Resume at 3:32' }).click();
  await expect.poll(() => playhead(page)).toBeGreaterThanOrEqual(212);
  await expect(passage(page)).toBeHidden();
});

test('a transcript without speakers gives its words alone', async ({ page }) => {
  await leave(page, sections, 212, 20 * HOUR);
  await page.goto(sections.path);
  await expect(passage(page)).toContainText(/Where you left off · 3:\d\d\s*Caption \d+, a few words long\./);
});

test('a reload or a page change while listening is no break', async ({ page, browserName }) => {
  test.skip(noAudioOutput(browserName), "CI's Firefox has no audio output");
  await leave(page, markdownAndFeed, 212, 20 * HOUR);
  await page.goto(markdownAndFeed.path);
  await actions(page).getByRole('button', { name: 'Resume at 3:32' }).click();
  await expect.poll(() => playhead(page)).toBeGreaterThan(213);
  await page.reload();
  await expect(actions(page).getByRole('button', { name: /^Resume at 3:3/ })).toBeVisible();
  await expect(page.locator('.script-line').first()).toContainText('Line 1.');
  await expect(passage(page)).toBeHidden();

  await page.getByRole('link', { name: 'About' }).first().click();
  await expect(page).toHaveURL(/\/about$/);
  await page.goBack();
  await expect(page.locator('.script-line').first()).toContainText('Line 1.');
  await expect(passage(page)).toBeHidden();
});

test('back by a link after a break, an episode still paused in the player opens on its last words', async ({
  page,
  browserName
}) => {
  test.skip(noAudioOutput(browserName), "CI's Firefox has no audio output");
  await leave(page, markdownAndFeed, 212, 20 * HOUR);
  await page.goto(markdownAndFeed.path);
  await actions(page).getByRole('button', { name: 'Resume at 3:32' }).click();
  await expect.poll(() => playhead(page)).toBeGreaterThan(212);
  await actions(page).getByRole('button', { name: 'Pause' }).click();
  await expect.poll(() => playing(page)).toBe(false);
  await expect(passage(page)).toBeHidden();

  await page.getByRole('link', { name: 'About' }).first().click();
  await expect(page).toHaveURL(/\/about$/);
  await page.evaluate((ago) => {
    for (const [key, value] of Object.entries(localStorage)) {
      if (key.startsWith('starpod:heard:')) {
        localStorage.setItem(key, `${value.split('@')[0]}@${Date.now() - ago}`);
      }
    }
  }, 20 * HOUR);
  await page.goBack();
  await expect(passage(page)).toContainText('Where you left off · 3:25 · Ada Lovelace');
  await actions(page).getByRole('button', { name: 'Play episode' }).click();
  await expect(passage(page)).toBeHidden();
  await expect.poll(() => playing(page)).toBe(true);
});

test('an hour away is no break', async ({ page }) => {
  await leave(page, markdownAndFeed, 212, HOUR);
  await page.goto(markdownAndFeed.path);
  await expect(page.locator('.script-line').first()).toContainText('Line 1.');
  await expect(passage(page)).toBeHidden();
  await expect(page.locator('[data-stage]')).not.toHaveAttribute('data-left-off');
});

test('a link to a moment comes first', async ({ page }) => {
  await leave(page, markdownAndFeed, 212, 20 * HOUR);
  await page.goto(`${markdownAndFeed.path}?t=95`);
  await expect(page.locator('.script-line[data-d="0"]')).toContainText('Line 10.');
  await expect(passage(page)).toBeHidden();
});

test("a clip left halfway is no break from the listener's own place", async ({ page, browserName }) => {
  test.skip(noAudioOutput(browserName), "CI's Firefox has no audio output");
  await leave(page, markdownAndFeed, 212, 20 * HOUR);
  await page.goto(`${markdownAndFeed.path}?t=95&end=130`);
  await actions(page).getByRole('button', { name: 'Play clip from 1:35' }).click();
  await expect.poll(() => playhead(page)).toBeGreaterThan(95.5);
  await actions(page).getByRole('button', { name: 'Pause' }).click();
  await expect.poll(() => playing(page)).toBe(false);

  await page.goto(markdownAndFeed.path);
  await expect(passage(page)).toContainText('Where you left off · 3:25 · Ada Lovelace');
  await expect(actions(page).getByRole('button', { name: 'Resume at 3:32' })).toBeVisible();
});

test('a clip still in the player keeps the script, on a page its link did not open', async ({
  page,
  browserName
}) => {
  test.skip(noAudioOutput(browserName), "CI's Firefox has no audio output");
  await leave(page, markdownAndFeed, 212, 20 * HOUR);
  await page.goto(`${markdownAndFeed.path}?t=95&end=130`);
  await actions(page).getByRole('button', { name: 'Play clip from 1:35' }).click();
  await expect.poll(() => playhead(page)).toBeGreaterThan(95.5);
  await actions(page).getByRole('button', { name: 'Pause' }).click();
  await expect.poll(() => playing(page)).toBe(false);

  await page.evaluate((path) => {
    const link = Object.assign(document.createElement('a'), { href: path, id: 'go' });
    link.textContent = 'Go';
    document.querySelector('main')!.prepend(link);
  }, markdownAndFeed.path);
  await page.locator('#go').click();
  await expect(page).toHaveURL(new RegExp(`${markdownAndFeed.path}$`));
  await expect(page.locator('.script-line[data-d="0"]')).toContainText('Line 10.');
  await expect(passage(page)).toBeHidden();
  await expect(page.locator('[data-stage]')).not.toHaveAttribute('data-left-off');
});

test('without a transcript, the episode resumes as ever', async ({ page }) => {
  await leave(page, ethics, 212, 20 * HOUR);
  await page.goto(ethics.path);
  await expect(actions(page).getByRole('button', { name: 'Resume at 3:32' })).toBeVisible();
  await expect(passage(page)).toBeHidden();
  await expect(page.locator('[data-stage]')).not.toHaveAttribute('data-left-off');
});

test('on a phone the words sit under the picture, and nothing moves to fit them', async ({
  page
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await leave(page, markdownAndFeed, 212, 20 * HOUR);

  // The page as it first paints, before any of its modules or lines arrive.
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route(
    (url) => url.host === new URL(page.url()).host,
    async (route) => {
      if (['script', 'fetch'].includes(route.request().resourceType())) {
        await held;
      }
      await route.fallback();
    }
  );
  await page.goto(markdownAndFeed.path, { waitUntil: 'commit' });
  await expect(page.locator('.ep-body')).toBeAttached();
  const title = page.locator('.stage-title');
  await expect(title).toBeVisible();
  const before = (await title.boundingBox())!;
  // The lines the page came with are not the ones it opens on.
  await expect(page.locator('.script-line').first()).toBeAttached();
  await expect(page.locator('.script-line').first()).toBeHidden();

  answer();
  await expect(passage(page)).toBeInViewport({ ratio: 1 });
  expect((await title.boundingBox())!.y).toBe(before.y);
  expect((await passage(page).boundingBox())!.y).toBeLessThan(before.y);
});

test('on a phone, a link from another page arrives with the title in its place', async ({
  page
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await leave(page, markdownAndFeed, 212, 20 * HOUR);
  await page.evaluate((path) => {
    const link = Object.assign(document.createElement('a'), { href: path, id: 'go' });
    link.textContent = 'Go';
    document.querySelector('main')!.prepend(link);
    const seen: Array<number> = [];
    const lines: Array<string> = [];
    Object.assign(window, { seen, lines });
    // Where the title is as the swap ends, when Chromium first lays it out,
    // and at each frame from then on; and the lines on screen meanwhile.
    const look = () => {
      seen.push(Math.round(document.querySelector('.stage-title')!.getBoundingClientRect().y));
      for (const line of document.querySelectorAll('.script-line')) {
        if (getComputedStyle(line).visibility === 'visible') {
          lines.push(line.textContent!);
        }
      }
      requestAnimationFrame(look);
    };
    document.addEventListener('astro:after-swap', () => queueMicrotask(look));
  }, markdownAndFeed.path);
  await page.locator('#go').click();
  await expect(passage(page)).toBeInViewport({ ratio: 1 });
  const seen = await page.evaluate(() => (window as unknown as { seen: Array<number> }).seen);
  expect([...new Set(seen)]).toHaveLength(1);
  // The lines the page came with are not the ones it opens on.
  expect(await page.evaluate(() => (window as unknown as { lines: Array<string> }).lines)).toEqual([]);
});
