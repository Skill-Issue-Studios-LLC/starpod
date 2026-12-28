import { type Page } from '@playwright/test';

import {
  archived,
  JSON_CHAPTERS,
  NOTES_CHAPTERS,
  type Episode
} from '../fixture-site/feed/episodes';
import { expect, test } from './fixture';

const fromFile = archived(28);
const fromPodlove = archived(27);
const fromNotes = archived(26);
const deadFile = archived(25);
const onlyQuotes = archived(24);
const listed = JSON_CHAPTERS.filter(({ toc }) => toc !== false);

// These tests need a clock, not a picture: on a loaded machine WebKit's HLS
// playhead has stood still after a seek. CI's Firefox plays no audio.
test.beforeEach(async ({ browserName, page }) => {
  if (browserName !== 'firefox') {
    await page.addInitScript(() => localStorage.setItem('starpod:medium', 'listen'));
  }
});

const section = (page: Page) => page.getByRole('region', { name: 'Chapters' });
const player = (page: Page) => page.locator('#player');
const media = <T>(page: Page, read: (video: HTMLVideoElement) => T) =>
  page.locator('video.starpod-media').evaluate(read as (el: Element) => T);
const playhead = (page: Page) => media(page, (video) => video.currentTime);

async function open(page: Page, episode: Episode) {
  await page.goto(episode.path);
  await expect(page.locator('astro-island:has(ol.chapters)')).not.toHaveAttribute('ssr', {
    timeout: 30_000
  });
}

/** Play from the chapter by its title, and wait for it to be heard. */
async function playFrom(page: Page, { title, startTime }: { title: string; startTime: number }) {
  await section(page).getByRole('link', { name: title, exact: false }).first().click();
  await expect.poll(() => playhead(page), { timeout: 20_000 }).toBeGreaterThan(startTime);
}

test.describe('the chapter list', () => {
  test('comes from the feed: a JSON file, or Podlove chapters', async ({ page }) => {
    await page.goto(fromFile.path);
    const links = section(page).getByRole('listitem');
    await expect(links).toHaveCount(listed.length);
    for (const [i, { title }] of listed.entries()) {
      await expect(links.nth(i)).toContainText(title);
    }
    await expect(
      section(page).getByRole('link', { name: 'Link for The news, briefly' })
    ).toHaveAttribute('href', 'https://example.com/news');
    // The notes held the same list; it is not shown twice.
    await expect(page.locator('#notes')).toContainText('And a line after them.');
    await expect(page.locator('#notes')).not.toContainText('Letters from listeners');

    await page.goto(fromPodlove.path);
    await expect(section(page).getByRole('listitem')).toHaveText([
      /0:00.*Podlove opens/,
      /1:30.*Simple & plain/,
      /3:20.*Podlove closes/
    ]);
  });

  test('comes out of the show notes, which keep their quotes', async ({ page }) => {
    await page.goto(fromNotes.path);
    await expect(section(page).getByRole('listitem')).toHaveText(
      NOTES_CHAPTERS.map(([, title]) => new RegExp(`${title.replace('?', '\\?')}$`))
    );
    const notes = page.locator('#notes');
    await expect(notes).not.toContainText('What a chapter is for');
    await expect(notes).not.toContainText('In this episode:');
    await expect(notes).toContainText('worth a thousand color bars');
  });

  test('is not there when the file is gone, or the notes only quote', async ({ page }) => {
    for (const episode of [deadFile, onlyQuotes]) {
      await page.goto(episode.path);
      await expect(page.locator('#notes')).toBeVisible();
      await expect(section(page)).toHaveCount(0);
      await expect(page.getByRole('link', { name: 'Chapters' })).toHaveCount(0);
    }
    await expect(page.locator('#notes')).toContainText('worth a thousand color bars');
  });
});

test('chapters are key moments of the video, or else of the audio', async ({ page }) => {
  const items = async (episode: Episode) => {
    const html = await (await page.request.get(episode.path)).text();
    return [
      ...html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)
    ].map(([, json]) => JSON.parse(json!));
  };
  const find = (all: Array<{ '@type': string }>, type: string) =>
    all.find((item) => item['@type'] === type) as Record<string, any>;

  const video = await items(fromFile);
  const clips = find(video, 'VideoObject').hasPart;
  expect(clips).toHaveLength(listed.length);
  expect(clips[2]).toEqual({
    '@type': 'Clip',
    name: listed[2]!.title,
    startOffset: 75,
    endOffset: 140,
    url: `https://fixture.starpod.dev${fromFile.path}?t=75`
  });
  expect(find(video, 'PodcastEpisode').associatedMedia.hasPart).toBeUndefined();

  const audio = await items(fromNotes);
  expect(find(audio, 'PodcastEpisode').associatedMedia.hasPart).toHaveLength(
    NOTES_CHAPTERS.length
  );
});

test('a chapter plays from its moment, and is marked in the list and the player', async ({
  page
}) => {
  test.slow();
  await open(page, fromFile);
  const [, , , letters, wrong] = listed;
  await playFrom(page, letters!);
  const current = section(page).locator('[aria-current]');
  await expect(current).toHaveCount(1);
  await expect(current).toContainText(letters!.title);
  await expect(player(page).locator('.island-name')).toContainText(letters!.title);
  await expect(player(page).locator('.chapter-tick')).toHaveCount(listed.length - 1);
  await expect(page.getByRole('slider', { name: 'Seek' })).toHaveAttribute(
    'aria-valuetext',
    new RegExp(`${letters!.title}$`)
  );

  await playFrom(page, wrong!);
  await expect(current).toContainText(wrong!.title);

  // Where the browser takes them, the system's player gets them too.
  const told = await page.evaluate(() =>
    'chapterInfo' in (globalThis.MediaMetadata?.prototype ?? {})
      ? (navigator.mediaSession.metadata as any).chapterInfo.map(
          (chapter: { title: string }) => chapter.title
        )
      : null
  );
  expect(told ?? listed.map(({ title }) => title)).toEqual(listed.map(({ title }) => title));
});

// Safari plays nothing that is asked for later than the tap.
test('a chapter plays from the tap, however slowly its audio loads', async ({ page, browserName }) => {
  test.skip(browserName === 'firefox', "CI's Firefox plays no audio");
  await page.addInitScript(() => {
    const asked: Array<string | undefined> = [];
    Object.assign(window, { asked });
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      asked.push(window.event?.type);
      return play.call(this);
    };
  });
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/quiet-5min.mp3*', async (route) => {
    await held;
    await route.fallback();
  });
  await open(page, fromFile);
  const letters = listed[3]!;
  await section(page).getByRole('link', { name: letters.title }).click();
  expect(await page.evaluate(() => (window as unknown as { asked: Array<string> }).asked)).toEqual(['click']);
  answer();
  await expect.poll(() => playhead(page), { timeout: 20_000 }).toBeGreaterThan(letters.startTime);
});

test('a chapter plays once the network is back, after its audio failed', async ({
  page,
  browserName
}) => {
  test.skip(browserName === 'firefox', "CI's Firefox plays no audio");
  let down = true;
  await page.route('**/quiet-5min.mp3*', (route) =>
    down ? route.fulfill({ status: 503, body: '' }) : route.fallback()
  );
  await open(page, fromFile);
  const chapter = section(page).getByRole('listitem').nth(3).getByRole('link').first();
  await chapter.click();
  // (It can stop too soon for a look at the player to catch it playing.)
  await expect(page.locator('#player').getByRole('status')).toHaveText("This episode couldn't load.", {
    timeout: 20_000
  });
  await expect(page.locator('html')).toHaveAttribute('data-playing', 'false');
  down = false;
  await chapter.click();
  await expect.poll(() => playhead(page), { timeout: 20_000 }).toBeGreaterThan(140);
});
