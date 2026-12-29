import { type Page } from '@playwright/test';

import { featured } from '../fixture-site/feed/episodes';
import { expect, test } from './fixture';

// The hero has video; the other is audio only.
const { hero, markdownAndFeed: audioEpisode } = featured;
const VIDEO_EPISODE = hero.path;
const AUDIO_EPISODE = audioEpisode.path;
const playEpisode = (episode: typeof hero) =>
  new RegExp(`^Play episode ${episode.number}`);

const media = (page: Page) => page.locator('video.starpod-media');
const home = (page: Page) =>
  // The home's hook class comes first; any utilities follow it.
  media(page).evaluate((video) => video.parentElement?.classList[0] ?? '');
const playhead = (page: Page) =>
  media(page).evaluate((video) => (video as HTMLVideoElement).currentTime);
// A flight takes half a second on a real screen. CI's Linux WebKit draws a
// playing video in software and renders the page at a few frames a second
// meanwhile (3-5, against 25-40 paused), so a flight, the wheel scroll that
// starts one, or a page change's view transition can take many seconds there.
const flight = { timeout: 20_000 };

// The app's own ready signals, rather than fixed waits: a page is ready
// once its stage controls have hydrated (Astro drops `ssr` from the island),
// and a client-side navigation has arrived when Astro fires astro:page-load.
async function open(page: Page, path: string) {
  await page.goto(path);
  await expect(page.locator('astro-island:has(.stage-play)').first()).not.toHaveAttribute(
    'ssr',
    { timeout: 30_000 }
  );
}

async function navigateBy(page: Page, link: ReturnType<Page['locator']>) {
  const arrived = page.evaluate(
    () =>
      new Promise<string>((resolve) =>
        document.addEventListener('astro:page-load', () => resolve(location.pathname), {
          once: true
        })
      )
  );
  await link.click();
  return arrived;
}

// CI's Playwright image has no sound server (Firefox logs "Unable to use
// PulseAudio"), so its Firefox can't play any audio: an episode's MP3 errors
// with MEDIA_ERR_DECODE, never plays and never ends. Chromium and WebKit
// cover these tests there; video episodes play in all three.
const noAudioOutput = (browserName: string) =>
  browserName === 'firefox' && !!process.env.CI;

async function expectPlaying(page: Page) {
  const from = await playhead(page);
  await expect.poll(() => playhead(page), { timeout: 15_000 }).toBeGreaterThan(from);
}

test('the picture leaves its stage for a corner, comes back, moves, expands and keeps playing across pages', async ({
  page
}) => {
  // A long journey: on CI's runners it takes 15–40s.
  test.slow();
  await open(page, VIDEO_EPISODE);
  await page.getByRole('button', { name: playEpisode(hero) }).first().click();
  await expectPlaying(page);
  await expect.poll(() => home(page), flight).toBe('stage-slot');

  // Scroll the stage away: the picture flies out to its corner.
  await page.mouse.wheel(0, 1200);
  await expect.poll(() => home(page), flight).toBe('player-media-frame');
  const picture = page.locator('[data-player-media]');
  await expect(picture).toHaveAttribute('data-station', 'corner');
  await expect(picture).toHaveAttribute('data-corner', 'se');
  await expectPlaying(page);

  // Keyboard: move it round to the next corner, and it remembers.
  await page.getByRole('button', { name: 'Move the picture to the bottom left corner' }).click();
  await expect(picture).toHaveAttribute('data-corner', 'sw');
  expect(await page.evaluate(() => localStorage.getItem('starpod:pip-corner'))).toBe('"sw"');

  // Drag it to the top right and let go: it lands in that corner. Wait for
  // the move above to land first, so the drag starts on the picture.
  const settled = async () => {
    const a = await page.locator('.player-media-box').boundingBox();
    await page.waitForTimeout(150);
    const b = await page.locator('.player-media-box').boundingBox();
    return Math.abs(a!.x - b!.x) + Math.abs(a!.y - b!.y);
  };
  await expect.poll(settled, { timeout: 10_000 }).toBeLessThan(1);
  const box = (await page.locator('.player-media-box').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  const viewport = page.viewportSize()!;
  for (let step = 1; step <= 8; step++) {
    await page.mouse.move(
      box.x + box.width / 2 + ((viewport.width * 0.85 - box.x - box.width / 2) * step) / 8,
      box.y + box.height / 2 + ((viewport.height * 0.2 - box.y - box.height / 2) * step) / 8
    );
    await page.waitForTimeout(16);
  }
  await page.mouse.up();
  await expect(picture).toHaveAttribute('data-corner', 'ne');

  // The island: one element with four homes, chosen by number as in the
  // demo, and published on <html>.
  const island = page.locator('#player');
  await page.keyboard.press('1');
  await expect(island).toHaveAttribute('data-state', 'pill');
  await expect(page.locator('html')).toHaveAttribute('data-island', 'pill');
  await page.keyboard.press('4');
  await expect(island).toHaveAttribute('data-state', 'rail');
  // In the rail it sits inside the sidebar.
  await expect
    .poll(async () => (await island.boundingBox())!.x + (await island.boundingBox())!.width)
    .toBeLessThan(300);

  // Its body opens the card, where the picture docks large and Up next waits.
  await island.locator('.island-name').click();
  await expect(island).toHaveAttribute('data-state', 'card');
  await expect(page.getByRole('heading', { name: 'Up next' })).toBeVisible();
  await expect.poll(() => home(page), flight).toBe('player-cell-media');

  // A tap on a shelf cover queues it to play next; its cover flies to Up next.
  const shelfCover = island.locator('.tile[data-slot="--slot-s0"]');
  await expect(shelfCover).toBeVisible();
  const queued = await shelfCover.getAttribute('data-id');
  await shelfCover.click();
  await expect(island.locator(`.tile[data-id="${queued}"]`)).toHaveAttribute('data-slot', '--slot-q0');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('starpod:queue')!)[0].id)).toBe(
    queued
  );

  // Escape closes the card back to the home it came from.
  await page.keyboard.press('Escape');
  await expect(island).toHaveAttribute('data-state', 'rail');
  await expect.poll(() => home(page), flight).toBe('player-media-frame');
  await page.keyboard.press('3');
  await expect(island).toHaveAttribute('data-state', 'dock');

  // Scroll back up: the picture returns to its stage.
  await page.mouse.wheel(0, -5000);
  await expect.poll(() => home(page), flight).toBe('stage-slot');

  // Navigate away with it playing: it keeps playing, floating in its corner.
  expect(await navigateBy(page, page.locator('a[href="/"]:visible').first())).toBe('/');
  await expect.poll(() => home(page), flight).toBe('player-media-frame');
  await expectPlaying(page);
});

test("the dock's menu opens over its button on a scrolled page", async ({ page }) => {
  // Placed by CSS anchors, WebKit put it as far off as the page was scrolled.
  await open(page, AUDIO_EPISODE);
  await page.getByRole('button', { name: playEpisode(audioEpisode) }).first().click();
  await expect(page.locator('#player')).toHaveAttribute('data-state', 'dock');
  await page.evaluate(() => window.scrollTo({ top: 900, behavior: 'instant' }));
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(300);

  const button = page.locator('.island-more-button');
  const menu = page.locator('#island-more');
  await button.click();
  await expect(menu).toBeVisible();
  const expectOverButton = () =>
    expect(async () => {
      const [over, under] = [(await menu.boundingBox())!, (await button.boundingBox())!];
      const gap = under.y - (over.y + over.height);
      expect(gap).toBeGreaterThan(0);
      expect(gap).toBeLessThan(30);
      expect(Math.abs(over.x + over.width - (under.x + under.width))).toBeLessThan(12);
    }).toPass({ timeout: 5000 });
  await expectOverButton();

  // It follows the button when the dock moves under it, and goes when it goes.
  const before = (await button.boundingBox())!.x;
  await page.keyboard.press('[');
  await expect.poll(async () => Math.abs((await button.boundingBox())!.x - before)).toBeGreaterThan(20);
  await expect(menu).toBeVisible();
  await expectOverButton();

  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
});

test('an audio episode docks its artwork in the player and plays Up next when it ends', async ({
  page,
  browserName
}) => {
  test.skip(noAudioOutput(browserName), "CI's Firefox has no audio output");
  // Queue an episode from its own page; the queue outlives the visit.
  await open(page, VIDEO_EPISODE);
  await page.getByRole('button', { name: 'Up next' }).click();
  await expect(page.getByRole('button', { name: 'Up next' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );

  await open(page, AUDIO_EPISODE);
  await page.getByRole('button', { name: playEpisode(audioEpisode) }).first().click();
  await expectPlaying(page);

  // Listening docks by default: the artwork goes to the player bar.
  await page.mouse.wheel(0, 1500);
  await expect.poll(() => home(page), flight).toBe('player-cell-media');

  // Jump to the end; the queued episode plays next and leaves the queue.
  await media(page).evaluate((video) => {
    const element = video as HTMLVideoElement;
    element.currentTime = element.duration - 1;
  });
  await expect(page.locator('.island-name b')).toContainText(hero.title, {
    timeout: 20_000
  });
  expect(await page.evaluate(() => localStorage.getItem('starpod:queue'))).toBe('[]');
});

test('Listen and Up next show as they were left, after a reload and on the next page', async ({
  page
}) => {
  await open(page, VIDEO_EPISODE);
  const actions = page.locator('.stage-actions');
  const listen = actions.getByRole('radio', { name: 'Listen' });
  await listen.click();
  await actions.getByRole('button', { name: 'Up next' }).click();

  await open(page, VIDEO_EPISODE);
  await expect(listen).toBeChecked();
  await expect(actions.getByRole('radio', { name: 'Watch' })).not.toBeChecked();
  await expect(actions.getByRole('button', { name: 'Up next' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );

  await navigateBy(page, page.locator('a.ep-pager-link').first());
  await expect(listen).toBeChecked();
});

test('an episode that ends is not heard again while the next one loads its player', async ({
  page,
  browserName
}) => {
  // Where HLS is not native (Firefox, for one) the next video waits for
  // hls.js. Stand in for such a browser and hold that import back.
  test.skip(browserName === 'webkit', 'WebKit plays HLS itself and never loads hls.js');
  test.skip(noAudioOutput(browserName), "CI's Firefox has no audio output");
  // It waits on a held-back hls.js and two episodes' players: ~23s locally.
  test.slow();
  await page.addInitScript(() => {
    const can = HTMLMediaElement.prototype.canPlayType;
    HTMLMediaElement.prototype.canPlayType = function (type: string) {
      return /mpegurl/i.test(type) ? '' : can.call(this, type);
    };
    localStorage.setItem('starpod:medium', 'watch');
  });
  await page.route(/hls/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 3000));
    await route.continue();
  });

  await open(page, VIDEO_EPISODE);
  await page.getByRole('button', { name: 'Up next' }).click();
  await open(page, AUDIO_EPISODE);
  await page.getByRole('button', { name: playEpisode(audioEpisode) }).first().click();
  await expectPlaying(page);

  const audio = await media(page).evaluate((video) => (video as HTMLVideoElement).currentSrc);
  await media(page).evaluate((video) => {
    const element = video as HTMLVideoElement;
    element.currentTime = element.duration - 1;
  });
  await expect(page.locator('.island-name b')).toContainText(hero.title, { timeout: 20_000 });
  // While hls.js loads, the finished episode's audio does not start over.
  for (let i = 0; i < 8; i++) {
    const replaying = await media(page).evaluate(
      (video, audio) => !(video as HTMLVideoElement).paused && (video as HTMLVideoElement).currentSrc === audio,
      audio
    );
    expect(replaying).toBe(false);
    await page.waitForTimeout(250);
  }
  // Then the next episode plays.
  await expectPlaying(page);
});

test("a new episode played from its hero starts on its own stage, not from another's picture", async ({
  page
}) => {
  // A page change with a video playing (see flight).
  test.slow();
  await open(page, VIDEO_EPISODE);
  await page.locator('.stage-play').click();
  await expectPlaying(page);
  // The next episode's page, with this one still playing in its corner.
  await navigateBy(page, page.locator('a.ep-pager-link').first());
  await expect(page.locator('astro-island:has(.stage-play)').first()).not.toHaveAttribute('ssr');
  const picture = page.locator('[data-player-media]');
  await expect(picture).toHaveAttribute('data-station', 'corner');
  await expect(picture).not.toHaveAttribute('data-parked');
  // Let it land in its corner first. (Its spring passes the corner by a few
  // pixels and turns round there: being still for a moment isn't landing.)
  await expect
    .poll(
      () =>
        picture
          .locator('> *')
          .first()
          .evaluate((box) => box.getAnimations().filter((a) => a instanceof CSSTransition).length),
      flight
    )
    .toBe(0);
  const corner = (await picture.locator('> *').first().boundingBox())!;
  // And let the page change finish: until then the page under it takes no clicks.
  await page.waitForFunction(
    () =>
      !document
        .getAnimations()
        .some((a) => (a.effect as KeyframeEffect | null)?.pseudoElement?.startsWith('::view-transition'))
  );

  await page.evaluate(() => {
    const frames: Array<[boolean, number, number, number, number]> = ((
      window as unknown as { flight: typeof frames }
    ).flight = []);
    const start = performance.now();
    const tick = () => {
      const outer = document.querySelector<HTMLElement>('[data-player-media]')!;
      const box = outer.firstElementChild!.getBoundingClientRect();
      frames.push([outer.hasAttribute('data-parked'), box.left, box.top, box.width, box.height]);
      if (performance.now() - start < 2000) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.locator('.stage[data-variant="page"] .stage-play').click();
  await expect.poll(() => home(page), flight).toBe('stage-slot');
  await page.waitForTimeout(2100);
  // Every frame the floating box still shows, it is where it was: nothing
  // flies up from the corner, and nothing grows from its size.
  const frames = await page.evaluate(
    () => (window as unknown as { flight: Array<[boolean, number, number, number, number]> }).flight
  );
  for (const [parked, x, y, width] of frames) {
    if (!parked) {
      expect(Math.abs(x - corner.x)).toBeLessThan(1);
      expect(Math.abs(y - corner.y)).toBeLessThan(1);
      expect(Math.abs(width - corner.width)).toBeLessThan(1);
    }
  }
});

test("a video that won't load gives way to its audio, and says so", async ({ page, browserName }) => {
  test.skip(noAudioOutput(browserName), "CI's Firefox has no audio output");
  await page.context().route(/\.m3u8/, (route) => route.fulfill({ status: 404 }));
  await open(page, VIDEO_EPISODE);
  await page.locator('.stage-play').click();
  const actions = page.locator('.stage-actions');
  await expect(actions).toContainText("The video couldn't load, so this is the audio.");
  await expect(actions.getByRole('radio', { name: 'Listen' })).toBeChecked();
  await expect(page.locator('#player').getByRole('status')).toHaveText(/video couldn't load/);
  await expectPlaying(page);
  // Not the visitor's choice: the next video is watched.
  await open(page, VIDEO_EPISODE);
  await expect(actions.getByRole('radio', { name: 'Watch' })).toBeChecked();
});

test('a video whose first request is dropped still plays as video', async ({ page, browserName }) => {
  test.skip(noAudioOutput(browserName), "CI's Firefox has no audio output");
  let asked = 0;
  await page.context().route(/\.m3u8/, (route) =>
    asked++ === 0 ? route.abort('connectionreset') : route.fallback()
  );
  await open(page, VIDEO_EPISODE);
  await page.locator('.stage-play').click();
  await expectPlaying(page);
  expect(asked).toBeGreaterThan(1);
  await expect(page.locator('.stage-actions').getByRole('radio', { name: 'Watch' })).toBeChecked();
  await expect(page.locator('.stage-actions')).not.toContainText("couldn't load");
});

test("an episode that won't load says so where it was pressed, and tries again", async ({
  page,
  browserName
}) => {
  test.skip(noAudioOutput(browserName), "CI's Firefox has no audio output");
  let down = true;
  await page.context().route(/\.(m3u8|ts|mp3)$/, (route) =>
    down ? route.abort('failed') : route.fallback()
  );
  // From the home page's hero.
  await page.goto('/');
  const pill = page.locator('.xp-hero').getByRole('button', { name: 'Try again' });
  await page.locator('.xp-hero-meta').getByRole('button', { name: 'Play episode' }).click();
  await expect(pill).toBeVisible({ timeout: 15_000 });
  const island = page.locator('#player');
  await expect(island.getByRole('status')).toHaveText("This episode couldn't load.");
  await expect(island.locator('.island-name')).toContainText("Couldn't load");
  await expect(island.getByRole('button', { name: 'Try again', exact: true })).toBeVisible();

  // And on the episode's own page.
  await open(page, VIDEO_EPISODE);
  await page.locator('.stage-play').click();
  const actions = page.locator('.stage-actions');
  await expect(actions).toContainText("This episode couldn't load.", { timeout: 15_000 });
  down = false;
  await actions.getByRole('button', { name: 'Try again' }).click();
  await expectPlaying(page);
  await expect(actions).not.toContainText("couldn't load");
  await expect(island.getByRole('status')).toBeEmpty();
});

test('flies back to its own stage from its corner after a client-side navigation', async ({
  page
}) => {
  // Two page changes with a video playing (see flight).
  test.slow();
  await open(page, VIDEO_EPISODE);
  await page.locator('.stage-play').click();
  await expectPlaying(page);
  await navigateBy(page, page.locator('a[href="/about"]:visible').first());
  await expect(page.locator('[data-player-media]')).toHaveAttribute('data-station', 'corner');

  await page.evaluate(() => {
    const frames: Array<number[]> = ((window as unknown as { flight: Array<number[]> }).flight = []);
    const start = performance.now();
    const tick = () => {
      const box = document.querySelector('[data-player-media]')!.firstElementChild!.getBoundingClientRect();
      frames.push([box.left, box.top, box.width, box.height]);
      if (performance.now() - start < 8000) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  // The floating picture's bar names its episode and links to it.
  await navigateBy(page, page.locator('.pip-title'));
  // It lands on its slot…
  const slot = page.locator('.stage[data-current] [data-media-slot]');
  await expect
    .poll(
      async () => {
        const [box, target] = await Promise.all([
          page.locator('[data-player-media] > *').first().boundingBox(),
          slot.boundingBox()
        ]);
        return box && target ? Math.max(Math.abs(box.x - target.x), Math.abs(box.y - target.y)) : Infinity;
      },
      flight
    )
    .toBeLessThan(2);
  // …and no frame on the way left the screen (a target measured before the
  // stage was marked current sent the picture thousands of pixels away).
  const frames = await page.evaluate(() => (window as unknown as { flight: Array<number[]> }).flight);
  for (const [, top, width] of frames) {
    expect(top).toBeGreaterThan(-60);
    expect(width).toBeGreaterThan(0);
  }
});

test('a queued cover dragged onto another slot reorders Up next', async ({ page }) => {
  await open(page, VIDEO_EPISODE);
  await page.locator('.stage-play').click();
  await expectPlaying(page);
  const island = page.locator('#player');
  await page.keyboard.press('2');
  await expect(island).toHaveAttribute('data-state', 'card');

  // Queue two from the shelf: each tap puts its cover first in Up next.
  const shelfCover = island.locator('.tile[data-slot="--slot-s0"]');
  const second = await shelfCover.getAttribute('data-id');
  await shelfCover.click();
  await expect(island.locator(`.tile[data-id="${second}"]`)).toHaveAttribute('data-slot', '--slot-q0');
  const first = await shelfCover.getAttribute('data-id');
  await shelfCover.click();
  await expect(island.locator(`.tile[data-id="${first}"]`)).toHaveAttribute('data-slot', '--slot-q0');
  await expect(island.locator(`.tile[data-id="${second}"]`)).toHaveAttribute('data-slot', '--slot-q1');
  // Let the covers land before taking hold of one.
  await expect
    .poll(() =>
      page.evaluate(
        () =>
          document
            .getAnimations()
            .filter((animation) => (animation.effect as KeyframeEffect)?.target?.closest('.tile'))
            .length
      )
    )
    .toBe(0);

  // Drag the second by its art, with real pointer moves, onto the first's
  // slot (Up next scrolled back into view: the taps scrolled to the shelf).
  await island.locator('.board-next').evaluate((tray) => tray.scrollIntoView({ block: 'nearest' }));
  const from = (await island.locator(`.tile[data-id="${second}"] .tile-face`).boundingBox())!;
  const to = (await island.locator('.slot[data-slot="--slot-q0"]').boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 12 });
  await expect(island.locator(`.tile[data-id="${second}"]`)).toHaveAttribute('data-held', '');
  await page.mouse.up();

  await expect(island.locator(`.tile[data-id="${second}"]`)).toHaveAttribute('data-slot', '--slot-q0');
  await expect(island.locator(`.tile[data-id="${first}"]`)).toHaveAttribute('data-slot', '--slot-q1');
  expect(
    await page.evaluate(() =>
      JSON.parse(localStorage.getItem('starpod:queue')!).map((episode: { id: string }) => episode.id)
    )
  ).toEqual([second, first]);
});

// The card, landed, with its shelf of covers, over a paused episode.
async function openCard(page: Page) {
  await open(page, VIDEO_EPISODE);
  await page.locator('.stage-play').click();
  await expectPlaying(page);
  const island = page.locator('#player');
  await island.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.keyboard.press('2');
  await expect(island).toHaveAttribute('data-state', 'card');
  await expect(island).not.toHaveAttribute('data-moving', { timeout: 10_000 });
  await expect(island.locator('.tile[data-slot="--slot-s1"]')).toBeVisible({ timeout: 15_000 });
  return island;
}

// The card still opening (its journey slowed), over the page's play button,
// when a shelf arrives whose covers can't be drawn: their titles have no text.
async function brokenShelfMidway(page: Page) {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/shelf.json', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    for (const episode of body) {
      episode.title = { toString: null };
    }
    await held;
    await route.fulfill({ response, json: body });
  });
  await open(page, VIDEO_EPISODE);
  await page.addStyleTag({ content: ':root { --slomo: 4 !important; }' });
  const opener = page.locator('.stage-play');
  const asked = page.waitForRequest('**/api/shelf.json');
  await opener.click();
  await asked;
  await opener.focus();
  const broken = page.waitForEvent('pageerror');
  const arrived = page.waitForResponse('**/api/shelf.json');
  await page.keyboard.press('2');
  const island = page.locator('#player');
  await expect(island).toHaveAttribute('data-state', 'card');
  release();
  await (await arrived).finished();
  return { broken, island, opener };
}

test("the card's link to its episode closes the card", async ({ page }) => {
  await open(page, VIDEO_EPISODE);
  await page.locator('.stage-play').click();
  await page.locator('#player').getByRole('button', { name: 'Pause', exact: true }).click();
  expect(await navigateBy(page, page.locator('a[href="/"]:visible').first())).toBe('/');
  const island = page.locator('#player');
  const link = island.getByRole('link', { name: 'Open the episode' });

  await page.keyboard.press('2');
  await expect(island).toHaveAttribute('data-state', 'card');
  expect(await navigateBy(page, link)).toBe(VIDEO_EPISODE);
  await expect(island).toHaveAttribute('data-state', 'dock');
  await expect(page.locator('body > [inert]')).toHaveCount(0);

  // On that page already, the link is only the card's way out.
  await expect(island).not.toHaveAttribute('data-moving');
  await page.evaluate(() => scrollTo({ top: 300, behavior: 'instant' }));
  await page.keyboard.press('2');
  await expect(island).toHaveAttribute('data-state', 'card');
  const entries = await page.evaluate(() => history.length);
  await link.click();
  await expect(island).toHaveAttribute('data-state', 'dock');
  expect(await page.evaluate(() => [history.length, scrollY])).toEqual([entries, 300]);
});

test('the card lands whole though its shelf cannot be drawn', async ({ page }) => {
  const { broken, island } = await brokenShelfMidway(page);
  await expect(island).toHaveAttribute('data-moving', '');
  await broken;
  await expect(island).not.toHaveAttribute('data-moving');
  expect(await page.locator('body > [inert]').count()).toBeGreaterThan(0);
  expect(await island.evaluate((el) => [el.style.width, el.style.height])).toEqual(['', '']);
});

test('the card closed midway gives the focus back though its shelf cannot be drawn', async ({ page }) => {
  const { broken, island, opener } = await brokenShelfMidway(page);
  await expect(island).toHaveAttribute('data-moving', '');
  await page.keyboard.press('Escape');
  await expect(island).not.toHaveAttribute('data-state', 'card');
  await expect(opener).toBeFocused();
  await broken;
});

test('a cover shows wherever it is dragged or flies, not only over its slot', async ({ page }) => {
  const island = await openCard(page);
  const cover = island.locator('.tile[data-slot="--slot-s0"]');
  await cover.scrollIntoViewIfNeeded();
  const id = await cover.getAttribute('data-id');
  const face = (await cover.locator('.tile-face').boundingBox())!;
  const [x, y] = [face.x + face.width / 2, face.y + face.height / 2];
  // (Another cover may be flying over it.)
  const shown = (x: number, y: number) =>
    page.evaluate(
      ([x, y]) =>
        document.elementsFromPoint(x!, y!).map((el) => el.closest<HTMLElement>('.tile')?.dataset.id),
      [x, y]
    );

  // Dragged a cover and a half away, into the next one's slot and past it.
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + face.width * 1.5, y, { steps: 6 });
  expect(await shown(x + face.width * 1.5, y)).toContain(id);
  await page.mouse.move(x, y, { steps: 6 });
  await page.mouse.up();
  await expect
    .poll(() => cover.locator('.tile-face').evaluate((el) => el.getAnimations().length))
    .toBe(0);

  // Queued by a tap, it flies from where it was: at a fiftieth of its speed,
  // it is still there.
  await page.evaluate(() => document.documentElement.style.setProperty('--slomo', '50'));
  await cover.click();
  await expect(island.locator(`.tile[data-id="${id}"]`)).toHaveAttribute('data-slot', '--slot-q0');
  const flying = (await island.locator(`.tile[data-id="${id}"] .tile-face`).boundingBox())!;
  const slot = (await island.locator('.slot[data-slot="--slot-q0"]').boundingBox())!;
  expect(Math.hypot(flying.x - slot.x, flying.y - slot.y)).toBeGreaterThan(100);
  expect(await shown(flying.x + flying.width / 2, flying.y + flying.height / 2)).toContain(id);
});

test('the clock holds its place while the medium or the episode changes', async ({ page, browserName }) => {
  test.skip(noAudioOutput(browserName), "CI's Firefox plays no audio");
  // Both were left partway.
  await page.addInitScript(
    ([hero, next]) => {
      localStorage.setItem(`starpod:pos:${hero}`, '100');
      localStorage.setItem(`starpod:pos:${next}`, '200');
    },
    [hero.guid, featured.heroNeighbor.guid]
  );
  await open(page, VIDEO_EPISODE);
  await page.locator('.stage-play').click();
  await expect.poll(() => playhead(page), { timeout: 15_000 }).toBeGreaterThan(100);

  // Every time the player shows, under the title it shows it for: the text,
  // the slider and the track's fill.
  await page.evaluate(() => {
    const island = document.getElementById('player')!;
    const scrub = island.querySelector<HTMLElement>('.island-scrub')!;
    const seen: Array<[string, number, number, number]> = [];
    (window as unknown as { seen: typeof seen }).seen = seen;
    const read = () => {
      const [minutes, seconds] = scrub.querySelector('.dock-time')!.textContent!.split(':').map(Number);
      seen.push([
        island.querySelector('.island-name b')!.textContent!,
        minutes! * 60 + seconds!,
        Number(scrub.querySelector<HTMLInputElement>('.scrubber')!.value),
        Number(scrub.style.getPropertyValue('--live-current-time'))
      ]);
    };
    const tick = () => {
      read();
      requestAnimationFrame(tick);
    };
    tick();
  });
  const seen = () =>
    page.evaluate(() =>
      (window as unknown as { seen: Array<[string, number, number, number]> }).seen.splice(0)
    );
  const expectAllFrom = (times: Array<Array<string | number>>, from: number, to: number) =>
    expect(times.filter((time) => time.slice(1).some((shown) => Number(shown) < from || Number(shown) > to))).toEqual([]);

  for (const medium of ['listen', 'watch']) {
    await page.keyboard.press('w');
    await expect(page.locator('html')).toHaveAttribute('data-medium', medium);
    await expectPlaying(page);
    expectAllFrom(await seen(), 99, 199);
  }

  const skip = page.locator('#player .island-skip button');
  await expect(skip).toHaveAccessibleName(`Skip to ${featured.heroNeighbor.title}`);
  await skip.click();
  await expect(page.locator('#player .island-name b')).toHaveText(featured.heroNeighbor.title);
  await expectPlaying(page);
  const shown = await seen();
  // (The track's fill is written a frame after the title.)
  expectAllFrom(shown.filter(([title]) => title === featured.heroNeighbor.title).slice(1), 199, 299);
});

test("a cover shows its focus ring, and queueing it from the keyboard keeps focus on the shelf", async ({ page, browserName }) => {
  const island = await openCard(page);
  const cover = island.locator('.tile[data-slot="--slot-s0"]');
  const id = await cover.getAttribute('data-id');
  await cover.locator('.tile-hit').focus();
  // Arrived at by Tab, as WebKit asks before it shows focus (there with Alt).
  const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
  await page.keyboard.press(`Shift+${tab}`);
  await page.keyboard.press(tab);
  await expect(cover.locator('.tile-hit')).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowLeft');
  await expect(cover.locator('.tile-hit')).toBeFocused();
  // Drawn outside the cover, with nothing between it and the card to clip it.
  const ring = await cover.evaluate((tile) => {
    for (let el: Element | null = tile.querySelector('.tile-hit'); el && el !== tile; el = el.parentElement) {
      const style = getComputedStyle(el);
      const clipped = el.parentElement !== tile && getComputedStyle(el.parentElement!).overflow !== 'visible';
      if (style.outlineStyle === 'solid' && parseFloat(style.outlineWidth) >= 2 && !clipped) {
        return true;
      }
    }
    return false;
  });
  expect(ring).toBe(true);

  const now = await page.locator('#player .island-name b').textContent();
  await page.keyboard.press('Enter');
  await expect(island.locator(`.tile[data-id="${id}"]`)).toHaveAttribute('data-slot', '--slot-q0');
  // The next cover has taken its slot, and the focus.
  await expect(cover.locator('.tile-hit')).toBeFocused();
  await expect(cover).toBeInViewport();
  const second = await cover.getAttribute('data-id');
  await page.keyboard.press('Enter');
  await expect(island.locator(`.tile[data-id="${second}"]`)).toHaveAttribute('data-slot', '--slot-q0');
  await expect(island.locator(`.tile[data-id="${id}"]`)).toHaveAttribute('data-slot', '--slot-q1');
  await expect(page.locator('#player .island-name b')).toHaveText(now!);
});

for (const key of ['Enter', 'Space']) {
  test(`${key} held down on a shelf cover queues that cover alone`, async ({ page }) => {
    const island = await openCard(page);
    const now = await page.locator('#player .island-name b').textContent();
    const cover = island.locator('.tile[data-slot="--slot-s0"]');
    const id = await cover.getAttribute('data-id');
    await cover.locator('.tile-hit').focus();
    // Down again without an up is how Playwright repeats a key.
    for (let i = 0; i < 5; i++) {
      await page.keyboard.down(key);
    }
    await page.keyboard.up(key);
    await expect(island.locator(`.tile[data-id="${id}"]`)).toHaveAttribute('data-slot', '--slot-q0');
    await expect(island.locator('.tile[data-slot^="--slot-q"]')).toHaveCount(1);
    await expect(page.locator('#player .island-name b')).toHaveText(now!);
  });
}

test("the card opened from the floating picture's bar takes focus, and keeps it in the player on Escape", async ({
  page
}) => {
  test.slow();
  await open(page, VIDEO_EPISODE);
  await page.locator('.stage-play').click();
  await expectPlaying(page);
  await page.mouse.wheel(0, 1200);
  await expect(page.locator('[data-player-media]')).toHaveAttribute('data-station', 'corner', flight);
  const open_ = page.locator('.pip-bar').getByRole('button', { name: 'Open the now-playing card' });
  await open_.focus();
  await page.keyboard.press('Enter');

  const island = page.locator('#player');
  const focusIn = () => island.evaluate((player) => player.contains(document.activeElement) && player !== document.activeElement);
  await expect(island).toHaveAttribute('data-state', 'card');
  expect(await focusIn()).toBe(true);
  await expect(island).not.toHaveAttribute('data-moving', { timeout: 10_000 });
  expect(await focusIn()).toBe(true);

  await page.keyboard.press('Escape');
  await expect(island).toHaveAttribute('data-state', 'dock');
  await expect(island).not.toHaveAttribute('data-moving', { timeout: 10_000 });
  expect(await focusIn()).toBe(true);
});

test("the player's keys work from its sliders and radios, which keep their own", async ({ page }) => {
  const island = await openCard(page);
  const playing = (name: 'Play' | 'Pause') =>
    expect(island.getByRole('button', { name, exact: true })).toBeVisible();

  // The card opens on its home control, a radio.
  await island.locator('input[name="island-home"][value="card"]').focus();
  await page.keyboard.press('k');
  await playing('Pause');
  await page.keyboard.press('Space');
  await playing('Play');

  const scrubber = island.locator('.scrubber');
  await scrubber.focus();
  await page.keyboard.press('Space');
  await playing('Pause');
  await page.keyboard.press('k');
  await playing('Play');
  await page.keyboard.press('m');
  await expect(island.getByRole('button', { name: 'Unmute', exact: true })).toBeVisible();
  await page.keyboard.press('Home');
  await expect(scrubber).toHaveValue('0');
});

test('arrow keys move the seek bar five seconds at a time', async ({ page }) => {
  const island = await openCard(page);
  const scrubber = island.locator('.scrubber');
  await scrubber.focus();
  // Where the media is once its seek has landed: until then currentTime only
  // says where it was asked to go. Each key waits for the last one's, since
  // WebKit on Linux loses a seek asked for before the one ahead of it began,
  // and stays where it was paused.
  const landed = () =>
    media(page).evaluate((video) => {
      const { currentTime, seeking } = video as HTMLVideoElement;
      return seeking ? NaN : currentTime;
    });
  // (Home alone does nothing to a slider already showing 0.)
  const paused = await playhead(page);
  await page.keyboard.press('PageUp');
  await expect.poll(landed).toBeGreaterThan(paused + 5);
  await page.keyboard.press('Home');
  await expect.poll(landed).toBe(0);
  for (const [key, at] of [
    ['ArrowRight', 5],
    ['ArrowUp', 10],
    ['ArrowLeft', 5],
    ['ArrowDown', 0],
    ['ArrowLeft', 0]
  ] as const) {
    await page.keyboard.press(key);
    await expect.poll(landed).toBeCloseTo(at, 1);
    await expect(scrubber).toHaveValue(String(at));
  }
});

test.describe('on a tablet', () => {
  for (const viewport of [
    { width: 820, height: 1180 },
    { width: 1180, height: 820 }
  ]) {
    test(`the card closes by its close and its grabber at ${viewport.width}x${viewport.height}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      // Firefox and WebKit have no touch screen to emulate: say the pointer is
      // coarse, as the player asks it.
      await page.addInitScript(() => {
        const ask = window.matchMedia.bind(window);
        window.matchMedia = (query) => ask(query === '(pointer: coarse)' ? 'all' : query);
      });
      const island = await openCard(page);
      const close = page.getByRole('button', { name: 'Close the now-playing card', exact: true });
      await expect(close).toBeInViewport({ ratio: 1 });
      const box = (await close.boundingBox())!;
      expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
      // Beside the home control, not over it.
      const station = (await island.locator('.island-station').first().boundingBox())!;
      expect(box.x).toBeGreaterThan(station.x + station.width);
      await close.press('Enter');
      await expect(island).toHaveAttribute('data-state', 'dock');
      await expect(island).not.toHaveAttribute('data-moving', { timeout: 10_000 });
      // The close goes with the card: the focus stays in the player.
      await expect(island.locator(':focus')).toHaveCount(1);

      await page.keyboard.press('2');
      await expect(island).toHaveAttribute('data-state', 'card');
      await expect(island).not.toHaveAttribute('data-moving', { timeout: 10_000 });
      const grabber = (await island.locator('.island-grab i').boundingBox())!;
      const x = grabber.x + grabber.width / 2;
      // Up, sideways, or down and back: none of them is a tap on it.
      for (const path of [[[0, -30]], [[120, 0]], [[0, 40], [0, 0]]]) {
        await page.mouse.move(x, grabber.y + 2);
        await page.mouse.down();
        for (const [dx, dy] of path) {
          await page.mouse.move(x + dx, grabber.y + 2 + dy, { steps: 5 });
        }
        await page.mouse.up();
        await expect(island).toHaveAttribute('data-state', 'card');
      }
      await page.mouse.move(x, grabber.y + 2);
      await page.mouse.down();
      await page.mouse.move(x, grabber.y + viewport.height / 2, { steps: 10 });
      await page.mouse.up();
      await expect(island).toHaveAttribute('data-state', 'dock');
    });
  }
});
