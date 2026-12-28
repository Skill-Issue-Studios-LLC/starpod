import type { Page } from '@playwright/test';

import { featured, type Episode } from '../fixture-site/feed/episodes';
import { expect, test } from './fixture';

const { bonus, feedOnly, longTranscript, markdownAndFeed, sections, shortStage, split } = featured;

/** Playback time, wherever the element is. */
const playhead = (page: Page) =>
  page.evaluate(() => document.querySelector<HTMLVideoElement>('video.starpod-media')?.currentTime ?? -1);
const playing = (page: Page) =>
  page.evaluate(() => document.documentElement.dataset.playing === 'true');
const stage = (page: Page) => page.locator('.stage-actions');
/** CI's Firefox can't play an episode's audio: player.spec.ts says why. */
const noAudioOutput = (browserName: string) => browserName === 'firefox' && !!process.env.CI;
const copied = (page: Page) =>
  page.evaluate(() => (window as unknown as { copied: Array<string> }).copied);

/** Select words of the first element `selector` finds, as a pointer or the keyboard would leave them. */
const selectWords = (page: Page, selector: string, words: string) =>
  page.evaluate(
    ([where, text]) => {
      const node = document.querySelector(where!)!.firstChild!;
      const at = node.textContent!.indexOf(text!);
      getSelection()!.setBaseAndExtent(node, at, node, at + text!.length);
    },
    [selector, words]
  );

test.beforeEach(async ({ page }) => {
  // The clipboard as the page writes it (WebKit and Firefox grant no reads),
  // and no share sheet unless a test gives one.
  await page.addInitScript(() => {
    const copied: Array<string> = [];
    Object.assign(window, { copied });
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: async (text: string) => void copied.push(text) }
    });
    Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
  });
});

/** Leave an episode at 3:20, as an earlier visit would. Returns a reader of the saved place. */
const leaveAt200 = async (page: Page, episode = markdownAndFeed) => {
  await page.goto('/');
  const id = await page.evaluate(async (path) => {
    const html = await (await fetch(path)).text();
    const doc = new DOMParser().parseFromString(html, 'text/html');
    return doc.querySelector<HTMLElement>('[data-media-slot]')!.dataset.episodeId!;
  }, episode.path);
  await page.evaluate((key) => localStorage.setItem(`starpod:pos:${key}`, '200'), id);
  return () => page.evaluate((key) => localStorage.getItem(`starpod:pos:${key}`), id);
};

/** Follow a link the way the site's own are followed, with the player playing on. */
const follow = async (page: Page, path: string) => {
  await page.evaluate((href) => {
    const link = document.createElement('a');
    link.href = href;
    document.body.append(link);
    link.click();
  }, path);
  await page.waitForURL(`**${path}`);
};

test('a link opens the episode at its time, without playing', async ({ page }) => {
  const saved = await leaveAt200(page);
  await page.goto(`${markdownAndFeed.path}?t=1m35s`);
  await expect(stage(page).getByRole('button', { name: 'Play from 1:35' })).toBeVisible();
  await expect(page.locator('.stage-frame').getByText('From 1:35')).toBeVisible();
  // The live script waits on the line said then.
  await expect(page.locator('.script-line[data-d="0"]')).toContainText('Line 10.');
  expect(await playing(page)).toBe(false);
  expect(await saved()).toBe('200');
  await expect(stage(page).getByRole('button', { name: 'Resume at 3:20 instead' })).toBeVisible();
  const canonical = await page.locator('link[rel="canonical"]').getAttribute('href');
  expect(new URL(canonical!).pathname + new URL(canonical!).search).toBe(markdownAndFeed.path);
});

for (const arriving of ['on a first load', 'from another page'] as const) {
  test(`a link's lines take the place of the opening ones, which never show, ${arriving}`, async ({
    page
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    let answer = () => {};
    const held = new Promise<void>((resolve) => (answer = resolve));
    await page.route('**/api/cues/*.json', async (route) => {
      await held;
      await route.fallback();
    });
    const path = `${markdownAndFeed.path}?t=95`;
    if (arriving === 'on a first load') {
      await page.goto(path);
    } else {
      await page.goto('/about');
      await follow(page, path);
    }
    const line = page.locator('.script-line[data-d="0"]');
    await expect(line).toContainText('Line 1.');
    await expect(line).toBeHidden();
    // The way out of the moment has its row by now.
    await expect(stage(page).getByRole('button', { name: 'Start from the beginning' })).toBeVisible();
    const notes = async () =>
      page.evaluate(() => document.querySelector('#notes')!.getBoundingClientRect().top + scrollY);
    const before = await notes();

    answer();
    await expect(line).toBeVisible();
    await expect(line).toContainText('Line 10.');
    expect(await notes()).toBeCloseTo(before, 0);
  });
}

test("Play starts at the link's time, and saves the place from there", async ({
  page,
  browserName
}) => {
  test.skip(noAudioOutput(browserName), "CI's Firefox has no audio output");
  const saved = await leaveAt200(page);
  await page.goto(`${markdownAndFeed.path}?t=1m35s`);
  await stage(page).getByRole('button', { name: 'Play from 1:35' }).click();
  await expect.poll(() => playhead(page)).toBeGreaterThan(95);
  expect(await playhead(page)).toBeLessThan(110);
  await expect(stage(page).getByRole('button', { name: 'Pause' })).toBeVisible();
  // Saved from there on.
  await expect.poll(saved, { timeout: 15_000 }).toMatch(/^(9\d|1\d\d)$/);
});

test.describe('going back to a link that is playing leaves playback where it is', () => {
  /** Play the link's moment and skip well past it, then go to About and back. */
  const playPastAndReturn = async (page: Page, section?: string) => {
    await stage(page).getByRole('button', { name: 'Play from 1:35' }).click();
    await expect.poll(() => playhead(page)).toBeGreaterThan(95);
    await page.keyboard.press('l');
    await page.keyboard.press('l');
    await expect.poll(() => playhead(page)).toBeGreaterThan(155);
    if (section) {
      await page.locator('[data-ep-nav]').getByRole('link', { name: section }).click();
      await expect(page).toHaveURL(/\?t=95#/);
    }
    await page.locator('.rail-nav a[href="/about"]').click();
    await expect(page).toHaveURL(/\/about$/);
    await page.goBack();
    await expect(page).toHaveURL(/\?t=95/);
    await expect(stage(page).getByRole('button', { name: 'Pause' })).toBeVisible();
    await page.waitForTimeout(500);
    expect(await playhead(page)).toBeGreaterThan(155);
  };

  test.beforeEach(({ browserName }) => {
    test.skip(noAudioOutput(browserName), "CI's Firefox has no audio output");
  });

  test('after a section link', async ({ page }) => {
    await page.goto(`${markdownAndFeed.path}?t=95`);
    await playPastAndReturn(page, 'Transcript');
  });

  test('after a section link, with reduced motion', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`${markdownAndFeed.path}?t=95`);
    await playPastAndReturn(page, 'Transcript');
  });

  test("when the site's router arrived after the player", async ({ page }) => {
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    // By what it does: its chunk has no name of its own.
    await page.route(/\/_astro\/[^/]*\.js$/, async (route) => {
      const response = await route.fetch();
      if ((await response.text()).includes('scrollRestoration')) {
        await held;
      }
      await route.fulfill({ response });
    });
    await page.goto(`${markdownAndFeed.path}?t=95`, { waitUntil: 'commit' });
    await expect(stage(page).getByRole('button', { name: 'Play from 1:35' })).toBeVisible();
    expect(await page.evaluate(() => history.state)).toBe(null);
    release();
    await expect.poll(() => page.evaluate(() => history.state)).not.toBe(null);
    await playPastAndReturn(page);
  });
});

test('the saved place is one press away from a link', async ({ page, browserName }) => {
  test.skip(noAudioOutput(browserName), "CI's Firefox has no audio output");
  await page.goto(`${feedOnly.path}?t=95`);
  await stage(page).getByRole('button', { name: 'Start from the beginning' }).click();
  await expect.poll(() => playing(page)).toBe(true);
  await expect.poll(() => playhead(page)).toBeGreaterThan(0);
  expect(await playhead(page)).toBeLessThan(30);
});

test('a time that is no time, or past the end, leaves the page as it is', async ({ page }) => {
  for (const query of ['?t=soon', '?t=999999', '?end=20']) {
    await page.goto(markdownAndFeed.path + query);
    await expect(stage(page).getByRole('button', { name: 'Share' })).toBeVisible();
    await expect(stage(page).getByRole('button', { name: 'Play episode' })).toBeVisible();
  }
});

test('a clip stops at its end, and then replays or goes on', async ({ page, browserName }) => {
  test.skip(noAudioOutput(browserName), "CI's Firefox has no audio output");
  const saved = await leaveAt200(page, feedOnly);
  await page.goto(`${feedOnly.path}?t=95&end=98`);
  await stage(page).getByRole('button', { name: 'Play clip from 1:35' }).click();
  await expect(stage(page).getByText('Stops at 1:38')).toBeVisible();
  const on = stage(page).getByRole('button', { name: 'Keep playing', exact: true });
  const replay = stage(page).getByRole('button', { name: 'Replay the clip' });
  await expect(replay).toBeVisible({ timeout: 20_000 });
  expect(await playing(page)).toBe(false);
  expect(await playhead(page)).toBeGreaterThanOrEqual(98);
  expect(await playhead(page)).toBeLessThan(100);

  await replay.click();
  await expect.poll(() => playhead(page)).toBeLessThan(98);
  await expect(replay).toBeVisible({ timeout: 20_000 });
  // Someone's clip doesn't move the listener's own place.
  expect(await saved()).toBe('200');

  await on.click();
  await expect.poll(() => playhead(page), { timeout: 20_000 }).toBeGreaterThan(100);
  expect(await playing(page)).toBe(true);
  await expect.poll(saved, { timeout: 15_000 }).toMatch(/^1\d\d$/);
});

test('a clip stays stopped at its end when Listen is chosen there', async ({ page, browserName }) => {
  test.skip(noAudioOutput(browserName), "CI's Firefox has no audio output");
  const saved = await leaveAt200(page, split);
  await page.goto(`${split.path}?t=95&end=97`);
  await stage(page).getByRole('button', { name: 'Play clip from 1:35' }).click();
  const replay = stage(page).getByRole('button', { name: 'Replay the clip' });
  await expect(replay).toBeVisible({ timeout: 20_000 });
  await stage(page).getByRole('radio', { name: 'Listen' }).click();
  await expect(page.locator('video.starpod-media[data-medium="listen"][data-ready]')).toBeAttached();
  await expect.poll(() => playhead(page)).toBeGreaterThanOrEqual(97);
  await page.waitForTimeout(500);
  await expect(replay).toBeVisible();
  expect(await saved()).toBe('200');
});

test("Up next starts an episode at its own place, though a link's page for it is open", async ({
  page,
  browserName
}) => {
  test.skip(noAudioOutput(browserName), "CI's Firefox has no audio output");
  await page.goto(split.path);
  await stage(page).getByRole('button', { name: 'Up next' }).click();
  await page.goto(`${feedOnly.path}?t=296`);
  await stage(page).getByRole('button', { name: 'Play from 4:56' }).click();
  await expect.poll(() => playhead(page)).toBeGreaterThan(296);
  await follow(page, `${split.path}?t=95&end=130`);
  await expect(stage(page).getByRole('button', { name: 'Pause' })).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => playhead(page), { timeout: 20_000 }).toBeGreaterThan(0.5);
  expect(await playhead(page)).toBeLessThan(30);
  await expect(stage(page).getByText('Stops at')).toBeHidden();
});

// The feed says this episode is over an hour long; its file is five minutes.
test("a link past the end of the file plays from the listener's own place", async ({
  page,
  browserName
}) => {
  test.skip(noAudioOutput(browserName), "CI's Firefox has no audio output");
  await page.addInitScript(() => localStorage.setItem('starpod:medium', 'listen'));
  const saved = await leaveAt200(page);
  await page.goto(`${markdownAndFeed.path}?t=3000`);
  await stage(page).getByRole('button', { name: 'Play from 50:00' }).click();
  await expect.poll(() => playhead(page), { timeout: 20_000 }).toBeGreaterThan(200);
  expect(await playhead(page)).toBeLessThan(220);
  expect(await playing(page)).toBe(true);
  expect(Number(await saved())).toBeGreaterThanOrEqual(200);
});

test('a clip the file ends before offers no playing on from the start', async ({ page, browserName }) => {
  test.skip(noAudioOutput(browserName), "CI's Firefox has no audio output");
  await page.addInitScript(() => localStorage.setItem('starpod:medium', 'listen'));
  const saved = await leaveAt200(page);
  await page.goto(`${markdownAndFeed.path}?t=296&end=400`);
  await stage(page).getByRole('button', { name: 'Play clip from 4:56' }).click();
  await expect(stage(page).getByRole('button', { name: 'Replay the clip' })).toBeVisible({ timeout: 20_000 });
  await expect(stage(page).getByRole('button', { name: 'Keep playing' })).toHaveCount(0);
  expect(await saved()).toBe('200');
  await stage(page).getByRole('button', { name: 'Play episode' }).click();
  await expect.poll(() => playhead(page), { timeout: 20_000 }).toBeLessThan(220);
  expect(await playhead(page)).toBeGreaterThanOrEqual(200);
});

test('a paused tab leaves a newer place alone when it closes', async ({ page, browserName }) => {
  test.skip(noAudioOutput(browserName), "CI's Firefox has no audio output");
  await page.addInitScript(() => localStorage.setItem('starpod:medium', 'listen'));
  await page.goto(feedOnly.path);
  await stage(page).getByRole('button', { name: 'Play episode' }).click();
  await expect.poll(() => playhead(page), { timeout: 20_000 }).toBeGreaterThan(1);
  await stage(page).getByRole('button', { name: 'Pause episode' }).click();
  const key = await page.evaluate(
    () => Object.keys(localStorage).find((name) => name.startsWith('starpod:pos:'))!
  );
  await page.waitForTimeout(500);
  await page.evaluate((name) => localStorage.setItem(name, '200'), key);
  await page.goto('/contact');
  expect(await page.evaluate((name) => localStorage.getItem(name), key)).toBe('200');
});

test('a clip can be let run past its end, where the saved place moves again', async ({
  page,
  browserName
}) => {
  test.skip(noAudioOutput(browserName), "CI's Firefox has no audio output");
  const saved = await leaveAt200(page, feedOnly);
  await page.goto(`${feedOnly.path}?t=95&end=100`);
  await stage(page).getByRole('button', { name: 'Play clip from 1:35' }).click();
  await stage(page).getByRole('button', { name: 'Keep playing after' }).click();
  await expect(stage(page).getByText('Stops at')).toBeHidden();
  await stage(page).getByRole('button', { name: 'Pause episode' }).click();
  await expect.poll(() => playing(page)).toBe(false);
  expect(await playhead(page)).toBeLessThan(100);
  expect(await saved()).toBe('200');

  await stage(page).getByRole('button', { name: 'Play episode' }).click();
  await expect.poll(() => playhead(page), { timeout: 20_000 }).toBeGreaterThan(101);
  expect(await playing(page)).toBe(true);
  await expect.poll(saved, { timeout: 15_000 }).toMatch(/^1\d\d$/);
});

test("a clip still stops at its end on the page of another episode's link", async ({
  page,
  browserName
}) => {
  test.skip(noAudioOutput(browserName), "CI's Firefox has no audio output");
  const saved = await leaveAt200(page, feedOnly);
  await page.goto(`${feedOnly.path}?t=95&end=101`);
  await stage(page).getByRole('button', { name: 'Play clip from 1:35' }).click();
  await expect.poll(() => playhead(page)).toBeGreaterThan(95);
  await follow(page, `${markdownAndFeed.path}?t=20`);
  await expect(stage(page).getByRole('button', { name: 'Play from 0:20' })).toBeVisible();
  await expect.poll(() => playing(page), { timeout: 20_000 }).toBe(false);
  expect(await playhead(page)).toBeGreaterThanOrEqual(101);
  expect(await playhead(page)).toBeLessThan(103);
  expect(await saved()).toBe('200');
});

test('a link to the episode that is paused shows its line, and the way out goes to the saved place', async ({
  page,
  browserName
}) => {
  test.skip(noAudioOutput(browserName), "CI's Firefox has no audio output");
  await leaveAt200(page, feedOnly);
  await page.goto(`${feedOnly.path}?t=95&end=130`);
  await stage(page).getByRole('button', { name: 'Play clip from 1:35' }).click();
  await expect.poll(() => playhead(page)).toBeGreaterThan(95);
  await stage(page).getByRole('button', { name: 'Pause episode' }).click();
  await follow(page, `${feedOnly.path}?t=60`);
  await expect(stage(page).getByRole('button', { name: 'Play from 1:00' })).toBeVisible();
  await expect(page.locator('.script-line[data-d="0"]')).toContainText('Line 6.');
  await stage(page).getByRole('button', { name: 'Resume at 3:20 instead' }).click();
  await expect.poll(() => playing(page)).toBe(true);
  await expect.poll(() => playhead(page)).toBeGreaterThan(200);
  expect(await playhead(page)).toBeLessThan(215);
  await expect(stage(page).getByText('Stops at')).toBeHidden();
});

test('a link to the episode that is playing goes there from another page, and it plays on', async ({
  page,
  browserName
}) => {
  test.skip(noAudioOutput(browserName), "CI's Firefox has no audio output");
  await page.goto(`${feedOnly.path}?t=95`);
  await stage(page).getByRole('button', { name: 'Play from 1:35' }).click();
  await expect.poll(() => playhead(page)).toBeGreaterThan(95);
  await follow(page, '/about');
  await follow(page, `${feedOnly.path}?t=60`);
  await expect.poll(() => playhead(page)).toBeLessThan(90);
  expect(await playhead(page)).toBeGreaterThanOrEqual(60);
  await expect(stage(page).getByRole('button', { name: 'Pause episode' })).toBeVisible();
  expect(await playing(page)).toBe(true);
});

test('Share copies the link, or the link at this time, and opens the share sheet', async ({
  page
}) => {
  await page.addInitScript(() => {
    const shared: Array<ShareData> = [];
    Object.assign(window, { shared });
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: async (data: ShareData) => void shared.push(data)
    });
  });
  await page.goto(`${markdownAndFeed.path}?t=95`);
  await stage(page).getByRole('button', { name: 'Share' }).click();
  const menu = page.locator('#stage-share');
  await menu.getByRole('button', { name: 'Copy link', exact: true }).click();
  await expect(menu.getByRole('button', { name: 'Copied' })).toBeVisible();
  await menu.getByRole('button', { name: 'Copy link at 1:35' }).click();
  await menu.getByRole('button', { name: 'Share with an app' }).click();
  const { origin } = new URL(page.url());
  expect(await copied(page)).toEqual([
    origin + markdownAndFeed.path,
    `${origin}${markdownAndFeed.path}?t=95`
  ]);
  expect(await page.evaluate(() => (window as unknown as { shared: unknown }).shared)).toEqual([
    { title: markdownAndFeed.title, url: origin + markdownAndFeed.path }
  ]);
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
});

test('Share says so when the share sheet does not open', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', {
      configurable: true,
      value: () => Promise.reject(new DOMException('No.', 'NotAllowedError'))
    });
  });
  await page.goto(feedOnly.path);
  await stage(page).getByRole('button', { name: 'Share' }).click();
  const menu = page.locator('#stage-share');
  await menu.getByRole('button', { name: 'Share with an app' }).click();
  await expect(menu.getByRole('button', { name: 'Could not share' })).toBeVisible();
  await expect(menu.getByRole('status')).toHaveText('Could not share');
});

test('Share offers no time for an episode not started, and no sheet where there is none', async ({
  page
}) => {
  await page.goto(feedOnly.path);
  await stage(page).getByRole('button', { name: 'Share' }).click();
  await expect(page.locator('#stage-share').getByRole('button')).toHaveText(['Copy link']);
});

for (const { path } of [split, markdownAndFeed]) {
  test(`the way out of a moment has its row before any script runs, on a phone, at ${path}`, async ({
    page
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    let release = () => {};
    const held = new Promise<void>((resolve) => (release = resolve));
    await page.route(/\/_astro\/[^/]*\.js$/, async (route) => {
      await held;
      await route.fallback();
    });
    const height = async () => (await stage(page).boundingBox())!.height;
    await page.goto(`${path}?t=95`, { waitUntil: 'commit' });
    await expect(stage(page).getByRole('button', { name: 'Play episode' })).toBeVisible();
    // (Its fonts too: with scripts held, document.fonts is never ready.)
    await page.waitForTimeout(500);
    const before = await height();
    release();
    await expect(stage(page).getByRole('button', { name: 'Start from the beginning' })).toBeVisible();
    await expect(stage(page).getByRole('button', { name: 'Play from 1:35' })).toBeVisible();
    expect(await height()).toBeCloseTo(before, 0);
  });
}

for (const { path } of [split, bonus]) {
  test(`the row under ${path} is as tall playing as before, on a phone`, async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(path);
    const height = async () => (await stage(page).boundingBox())!.height;
    const before = await height();
    await stage(page).getByRole('button', { name: 'Play episode' }).click();
    await expect(stage(page).locator('.button-secondary[inert]')).toBeAttached();
    expect(await height()).toBeCloseTo(before, 1);
    await expect(stage(page).getByRole('button', { name: 'Share' })).toBeVisible();
  });
}

test('sharing lines leaves the page as long as its folded transcript', async ({ page }) => {
  await page.goto(longTranscript.path);
  await expect(page.locator('.transcript [role="status"]')).toBeAttached();
  const past = await page.evaluate(
    () =>
      document.documentElement.scrollHeight -
      scrollY -
      document.querySelector('main')!.getBoundingClientRect().bottom
  );
  expect(past).toBeLessThan(200);
});

/** One quote per kind of transcript: its words, and the link they make. */
const quotes: Array<{
  kind: string;
  episode: Episode;
  words: string;
  query: string;
  from: string;
}> = [
  {
    kind: "a feed's captions, with no speakers",
    episode: sections,
    // Said at 0:45, in the live line that runs from 0:42 to 0:52. Its
    // paragraph is far longer.
    words: 'Caption 14',
    query: '?t=42&end=53',
    from: 'Caption 13, a few words long. Caption 14, a few words long.'
  },
  {
    kind: 'timed markdown',
    episode: split,
    words: 'made up',
    query: '?t=81&end=88',
    from: 'Line 1.'
  }
];

for (const { kind, episode, words, query, from } of quotes) {
  test(`a quote from ${kind} is shared by selecting it, and its link lands on it`, async ({
    page
  }) => {
    await page.goto(episode.path);
    await page.locator('.transcript').scrollIntoViewIfNeeded();
    await page.getByRole('button', { name: 'Read the full transcript' }).click();
    const turn = page.locator('.ep-turn-text', { hasText: words }).first();
    await turn.scrollIntoViewIfNeeded();
    await turn.evaluate((el) => el.setAttribute('data-test-turn', ''));
    await selectWords(page, '[data-test-turn]', words);

    const share = page.getByRole('button', { name: 'Share this quote' });
    await expect(share).toBeVisible();
    const pill = (await share.boundingBox())!;
    const chosen = await page.evaluate(() => {
      const box = getSelection()!.getRangeAt(0).getBoundingClientRect();
      return { bottom: box.bottom, right: box.right };
    });
    expect(Math.abs(pill.y - chosen.bottom)).toBeLessThan(24);
    // The selection, and what it copies, is still the visitor's own.
    expect(await page.evaluate(() => getSelection()!.toString())).toBe(words);

    await share.click();
    await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
    expect(await page.evaluate(() => getSelection()!.toString())).toBe(words);
    const [text, link] = (await copied(page))[0]!.split('\n');
    expect(text).toBe(`“${words}”`);
    expect(link).toContain(`${episode.path}${query}`);
    expect(new URL(link!).hash).toBe('#transcript');

    await page.goto('about:blank');
    await page.goto(link!);
    const quoted = page.locator('[data-quoted]');
    await expect(quoted).toHaveCount(1);
    await expect(quoted).toContainText(from);
    await expect(quoted).toBeInViewport();
    if (episode === sections) {
      const marked = () =>
        page.evaluate(() => [...(CSS.highlights.get('ep-quote') ?? [])].map(String).join('|'));
      await expect.poll(marked).toMatch(/^Caption 13,.*Caption 15, a few words long\.$/);
    }
    await expect(page.locator('.transcript')).not.toHaveAttribute('data-clamped');
    expect(await playing(page)).toBe(false);
  });
}

test('a quote from inside a long turn waits for the times of its words', async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(`**/api/cues/${sections.slug}.json`, async (route) => {
    await held;
    await route.fallback();
  });
  await page.goto(sections.path);
  const turn = page.locator('.ep-turn-text', { hasText: 'Caption 14' }).first();
  await turn.evaluate((el) => el.setAttribute('data-test-turn', ''));
  await selectWords(page, '[data-test-turn]', 'Caption 14');
  await page.getByRole('button', { name: 'Share this quote' }).click();
  await page.waitForTimeout(300);
  release();
  await expect.poll(() => copied(page)).toHaveLength(1);
  expect((await copied(page))[0]).toContain(`${sections.path}?t=42&end=53#transcript`);
});

test('a link into a long transcript lands far down it and stays there', async ({ page }) => {
  await page.goto(`${split.path}?t=1000&end=1010#transcript`);
  const quoted = page.locator('[data-quoted]').first();
  await expect(quoted).toBeInViewport();
  // Past the time the page above takes to settle.
  await page.waitForTimeout(2500);
  await expect(quoted).toBeInViewport();
});

for (const [where, place] of [
  ['above the transcript', 300],
  ['in lines folded away until then', 5000]
] as const) {
  test(`going back to a quote goes to where the reader was, ${where}`, async ({ page }) => {
    await page.goto(`${split.path}?t=1000&end=1010#transcript`);
    await expect(page.locator('[data-quoted]').first()).toBeInViewport();
    // Past the time the page above takes to settle.
    await page.waitForTimeout(2500);
    await page.evaluate((top) => scrollTo({ behavior: 'instant', top }), place);
    await expect.poll(() => page.evaluate(() => Math.round(history.state.scrollY))).toBe(place);
    await page.locator('.rail-nav a[href="/about"]').click();
    await expect(page).toHaveURL(/\/about$/);
    await page.goBack();
    await expect(page.locator('[data-quoted]').first()).toBeAttached();
    await page.waitForTimeout(500);
    expect(Math.abs((await page.evaluate(() => scrollY)) - place)).toBeLessThan(3);
  });
}

test('a link to a quote lands on it though the page it is on was reloaded', async ({ page }) => {
  await page.goto('/about');
  await page.reload();
  await follow(page, `${split.path}?t=1000&end=1010#transcript`);
  await expect(page.locator('[data-quoted]').first()).toBeInViewport();
});

test('a link to words far down a long paragraph lands on the words', async ({ page }) => {
  // The last words of a paragraph taller than the screen.
  await page.setViewportSize({ width: 320, height: 400 });
  await page.goto(`${sections.path}?t=136&end=148#transcript`);
  const words = () =>
    page.evaluate(() => {
      const [range] = CSS.highlights.get('ep-quote') ?? [];
      const box = (range as Range | undefined)?.getBoundingClientRect();
      return box && { text: String(range), seen: box.top > 60 && box.bottom < innerHeight - 60 };
    });
  await expect.poll(words).toMatchObject({ seen: true });
  // Past the time the page above takes to settle.
  await page.waitForTimeout(2500);
  expect(await words()).toMatchObject({ seen: true });
});

test('words found after the reader has gone on mark nothing on the next page', async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(`**/api/cues/${sections.slug}.json`, async (route) => {
    await held;
    await route.fallback();
  });
  await page.goto(`${sections.path}?t=42&end=53#transcript`);
  await expect(page.locator('[data-quoted]')).toHaveCount(1);
  await follow(page, `${split.path}?t=81&end=88#transcript`);
  await expect(page.locator('[data-quoted]')).toContainText('Line 1.');
  const answered = page.waitForResponse(`**/api/cues/${sections.slug}.json`);
  release();
  await (await answered).finished();
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => CSS.highlights.has('ep-quote'))).toBe(false);
});

test('a quote of the last line stops with the episode, and leaves the saved place', async ({
  page,
  browserName
}) => {
  const saved = await leaveAt200(page, feedOnly);
  await page.goto(feedOnly.path);
  await page.locator('.transcript').scrollIntoViewIfNeeded();
  await page.getByRole('button', { name: 'Read the full transcript' }).click();
  const last = page.locator('.ep-turn-text').last();
  await last.scrollIntoViewIfNeeded();
  await last.evaluate((el) => el.setAttribute('data-test-turn', ''));
  await selectWords(page, '[data-test-turn]', 'Line 30.');
  await page.getByRole('button', { name: 'Share this quote' }).click();
  await expect.poll(() => copied(page)).toHaveLength(1);
  const link = (await copied(page))[0]!.split('\n')[1]!;
  expect(link).toContain(`${feedOnly.path}?t=295&end=${feedOnly.duration}#transcript`);

  test.skip(noAudioOutput(browserName), "CI's Firefox has no audio output");
  await page.goto('about:blank');
  await page.goto(link);
  await stage(page).getByRole('button', { name: 'Play clip from 4:55' }).click();
  await expect(stage(page).getByRole('button', { name: 'Replay the clip' })).toBeVisible({
    timeout: 20_000
  });
  expect(await saved()).toBe('200');
});

test('a line is shared from the keyboard, after its timestamp', async ({ browserName, page }) => {
  await page.goto(markdownAndFeed.path);
  const line = page.locator('.ep-turn').nth(1);
  await line.locator('.seek-chip').focus();
  const share = line.getByRole('button', { name: 'Share this line' });
  await expect(share).toBeVisible();
  // Safari tabs to buttons with Option held.
  await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
  await expect(share).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('status').getByText('Quote and link copied')).toBeAttached();
  expect((await copied(page))[0]).toContain(`${markdownAndFeed.path}?t=15&end=26#transcript`);
  expect((await copied(page))[0]).toMatch(/^“Line 2\. /);
});

test('the line button moves nothing, in either kind of transcript', async ({ page }) => {
  for (const episode of [markdownAndFeed, feedOnly, shortStage]) {
    await page.goto(episode.path);
    await page.locator('.transcript').scrollIntoViewIfNeeded();
    const line = page.locator('.transcript p').nth(1);
    const words = () =>
      line.evaluate((el) => {
        const { height, width } = el.getBoundingClientRect();
        return { height, width };
      });
    const before = await words();
    await line.hover();
    await expect(line.getByRole('button', { name: 'Share this line' })).toBeVisible();
    expect(await words()).toEqual(before);
  }
});

test('selecting outside the transcript offers nothing, and letting go puts the offer away', async ({
  page
}) => {
  await page.goto(split.path);
  const share = page.getByRole('button', { name: 'Share this quote' });
  await selectWords(page, '.ep-turn-text', 'made up');
  await expect(share).toBeVisible();
  await page.evaluate(() => getSelection()!.removeAllRanges());
  await expect(share).toBeHidden();
  await selectWords(page, '#notes-heading', 'Show');
  await page.waitForTimeout(500);
  await expect(share).toBeHidden();
});

test('words selected before the page has started are offered too', async ({ page }) => {
  const selected = Promise.withResolvers<void>();
  // The transcript's script waits for the selection.
  const script = /InteractiveTranscript[^/]*\.js/;
  await page.route(script, async (route) => {
    await selected.promise;
    await route.fallback();
  });
  const asked = page.waitForRequest(script);
  await page.goto(split.path, { waitUntil: 'domcontentloaded' });
  await asked;
  await selectWords(page, '.ep-turn-text', 'made up');
  selected.resolve();
  await expect(page.getByRole('button', { name: 'Share this quote' })).toBeVisible();
});

test('Escape puts the offer away, from the words and from the offer itself', async ({ page }) => {
  await page.goto(split.path);
  const share = page.getByRole('button', { name: 'Share this quote' });
  await selectWords(page, '.ep-turn-text', 'made up');
  await expect(share).toBeVisible();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  await expect(share).toBeHidden();

  await selectWords(page, '.ep-turn-text', 'conversation');
  await expect(share).toBeVisible();
  await share.focus();
  await page.keyboard.press('Escape');
  await page.waitForTimeout(500);
  await expect(share).toBeHidden();
});

test.describe('by touch', () => {
  test.use({ hasTouch: true, viewport: { height: 844, width: 390 } });

  test('tapping a line offers it, and shares it through the phone', async ({ browserName, page }) => {
    test.skip(browserName === 'firefox', 'Playwright gives Firefox no coarse pointer');
    await page.addInitScript(() => {
      const shared: Array<ShareData> = [];
      Object.assign(window, { shared });
      Object.defineProperty(navigator, 'share', {
        configurable: true,
        value: async (data: ShareData) => void shared.push(data)
      });
      const real = window.matchMedia.bind(window);
      window.matchMedia = (query) => real(query === '(pointer: coarse)' ? 'all' : query);
    });
    await page.goto(markdownAndFeed.path);
    const line = page.locator('.ep-turn').first();
    await line.scrollIntoViewIfNeeded();
    await line.locator('.ep-turn-text').tap();
    await line.getByRole('button', { name: 'Share this line' }).tap();
    const { origin } = new URL(page.url());
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { shared: Array<ShareData> }).shared))
      .toMatchObject([
        {
          title: markdownAndFeed.title,
          url: `${origin}${markdownAndFeed.path}?t=5&end=16#transcript`
        }
      ]);
  });
});

test('the chosen speed is there on the next visit', async ({ page }) => {
  // Wide enough for the dock to show its speed button.
  await page.setViewportSize({ height: 900, width: 1760 });
  await page.goto(feedOnly.path);
  await stage(page).getByRole('button', { name: 'Play episode' }).click();
  await page.getByRole('button', { name: /^Playback speed 1×/ }).click();
  await expect(page.getByRole('button', { name: /^Playback speed 1.25×/ })).toBeVisible();
  await page.goto(split.path);
  await stage(page).getByRole('button', { name: 'Play episode' }).click();
  await expect(page.getByRole('button', { name: /^Playback speed 1.25×/ })).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => document.querySelector<HTMLVideoElement>('video.starpod-media')?.playbackRate)
    )
    .toBe(1.25);
});
