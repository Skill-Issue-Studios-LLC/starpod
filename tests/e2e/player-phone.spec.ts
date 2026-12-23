import { type Page } from '@playwright/test';

import { featured } from '../fixture-site/feed/episodes';
import { expect, test } from './fixture';

// The player on a phone's screen (the site's phone query: up to 767px wide,
// or a landscape screen up to 500px tall).
test.use({ viewport: { width: 393, height: 659 }, hasTouch: true });

// The hero has video and a transcript of seek chips.
const VIDEO_EPISODE = featured.hero.path;

const media = (page: Page) => page.locator('video.starpod-media');
const home = (page: Page) => media(page).evaluate((video) => video.parentElement?.className ?? '');

async function open(page: Page, path: string) {
  await page.goto(path);
  await expect(page.locator('astro-island:has(.stage-play)').first()).not.toHaveAttribute('ssr', {
    timeout: 30_000
  });
}

async function play(page: Page) {
  await page.locator('.stage[data-variant="page"] .stage-play').click();
  const from = await media(page).evaluate((video) => (video as HTMLVideoElement).currentTime);
  await expect
    .poll(() => media(page).evaluate((video) => (video as HTMLVideoElement).currentTime), { timeout: 15_000 })
    .toBeGreaterThan(from);
}

// For tests of the island itself: the episode is in the player, paused, so
// nothing waits on the video's network or its decoding.
async function start(page: Page) {
  await page.locator('.stage[data-variant="page"] .stage-play').click();
  const island = page.locator('#player');
  await island.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(island.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
}

test("the picture plays in the dock, clear of the transcript's seek chips", async ({ page }) => {
  await open(page, VIDEO_EPISODE);
  await play(page);
  // Reading the transcript, the stage has scrolled away: the picture goes
  // to the dock rather than floating over the page.
  await page.evaluate(() =>
    document.querySelector('article.transcript')!.scrollIntoView({ block: 'start' })
  );
  await expect.poll(() => home(page)).toBe('player-cell-media');
  // No seek chip on screen above the dock is under the picture (the page's
  // own sticky chrome may cover one at the top; the player may not).
  const covered = await page.evaluate(() => {
    const dockTop = document.getElementById('player')!.getBoundingClientRect().top;
    return [...document.querySelectorAll<HTMLElement>('article.transcript .seek-chip')]
      .map((chip) => chip.getBoundingClientRect())
      .filter((box) => box.top > 0 && box.bottom < dockTop)
      .map((box) => document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2))
      .filter((hit) => hit?.closest('.player-air, #player')).length;
  });
  expect(covered).toBe(0);
});

test('the picture flying into the card never takes a tap on its close', async ({ page, browserName }) => {
  await open(page, VIDEO_EPISODE);
  await start(page);
  // The whole flight is stepped through by hand, in one go: a slow machine
  // draws only a frame or two of it, and may draw none of the crossing.
  const seen = await page.locator('#player .island-name').evaluate((name: HTMLElement) => {
    name.click();
    const close = document.querySelector('.island-close button')!;
    const picture = document.querySelector('.player-media-box')!;
    const steps: Array<{ crossed: boolean; taken: boolean }> = [];
    for (let ms = 0; ms <= 900; ms += 10) {
      for (const animation of document.getAnimations()) {
        if (animation instanceof CSSTransition) {
          animation.pause();
          animation.currentTime = ms;
        }
      }
      const box = close.getBoundingClientRect();
      const x = box.x + box.width / 2;
      const y = box.y + box.height / 2;
      const over = picture.getBoundingClientRect();
      steps.push({
        crossed: x > over.left && x < over.right && y > over.top && y < over.bottom,
        taken: Boolean(document.elementFromPoint(x, y)?.closest('.player-media'))
      });
    }
    return steps;
  });
  // (Firefox puts the picture in its place at once.)
  if (browserName !== 'firefox') {
    expect(seen.filter(({ crossed }) => crossed).length).toBeGreaterThan(0);
  }
  expect(seen.filter(({ taken }) => taken)).toEqual([]);
});

test('the card closes from its visible close, and from a swipe down its top', async ({ page }) => {
  await open(page, VIDEO_EPISODE);
  await start(page);
  const island = page.locator('#player');
  await island.locator('.island-name').click();
  await expect(island).toHaveAttribute('data-state', 'card');
  // No home control on a phone: the card's own close stands in for it.
  await expect(island.getByRole('radiogroup', { name: 'Player home' }).first()).toBeHidden();
  const close = page.getByRole('button', { name: 'Close the now-playing card', exact: true });
  await expect(close).toBeVisible();
  await expect(close).toBeFocused();
  const box = (await close.boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  await close.click();
  await expect(island).toHaveAttribute('data-state', 'dock');

  await island.locator('.island-name').click();
  await expect(island).toHaveAttribute('data-state', 'card');
  // Once it has landed (the journey takes under a second).
  await expect(island).not.toHaveAttribute('data-moving');
  const strip = (await island.locator('.island-grab').boundingBox())!;
  const x = strip.x + strip.width / 2;
  await page.mouse.move(x, strip.y + 10);
  await page.mouse.down();
  for (let step = 1; step <= 10; step++) {
    await page.mouse.move(x, strip.y + 10 + step * 40);
  }
  await page.mouse.up();
  await expect(island).toHaveAttribute('data-state', 'dock');
});

test('the card opens at its top, however far down it was left', async ({ page }) => {
  await open(page, VIDEO_EPISODE);
  await start(page);
  const island = page.locator('#player');
  await island.locator('.island-name').click();
  await expect(island).not.toHaveAttribute('data-moving');
  await page.mouse.move(200, 400);
  await page.mouse.wheel(0, 300);
  await expect.poll(() => island.evaluate((card) => card.scrollTop)).toBeGreaterThan(0);
  await page.keyboard.press('Escape');
  await expect(island).toHaveAttribute('data-state', 'dock');
  await expect(island).not.toHaveAttribute('data-moving');
  await island.locator('.island-name').click();
  await expect(island).toHaveAttribute('data-state', 'card');
  await expect(island).not.toHaveAttribute('data-moving');
  expect(await island.evaluate((card) => card.scrollTop)).toBe(0);
  await expect(page.getByRole('button', { name: 'Close the now-playing card', exact: true })).toBeInViewport({ ratio: 1 });
});

test("a queued episode's remove shows on a touch screen, off its cover", async ({ page }) => {
  await open(page, VIDEO_EPISODE);
  await start(page);
  const island = page.locator('#player');
  await island.locator('.island-name').click();
  await expect(island).not.toHaveAttribute('data-moving');
  const cover = island.locator('.tile[data-slot="--slot-s0"]');
  await expect(cover).toBeVisible({ timeout: 15_000 });
  const queued = await cover.getAttribute('data-id');
  await cover.locator('.tile-hit').click();
  const row = island.locator('.board-row').first();
  const remove = row.getByRole('button', { name: /^Remove .+ from Up next$/ });
  // Shown without hover, 44px, and clear of the cover (a tap there plays it).
  await expect(remove).toBeVisible();
  const box = (await remove.boundingBox())!;
  expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  const art = (await island.locator(`.tile[data-id="${queued}"] .tile-face`).boundingBox())!;
  expect(box.x >= art.x + art.width || box.y >= art.y + art.height).toBe(true);
  await remove.click();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('starpod:queue')!).length)).toBe(0);
});

test("the dock's pause and play leave the card closed", async ({ page }) => {
  await open(page, VIDEO_EPISODE);
  await page.locator('.stage[data-variant="page"] .stage-play').click();
  const island = page.locator('#player');
  await island.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(island.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await island.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(island.getByRole('button', { name: 'Pause', exact: true })).toBeVisible();
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

// A finger's path as real touches, which the browser scrolls or drags by.
// (Only Chromium takes them from a test.)
async function finger(page: Page, path: Array<[number, number]>, { hold = 0 } = {}) {
  const touch = await page.context().newCDPSession(page);
  const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', at?: [number, number]) =>
    touch.send('Input.dispatchTouchEvent', { type, touchPoints: at ? [{ x: at[0], y: at[1] }] : [] });
  await send('touchStart', path[0]);
  await page.waitForTimeout(hold);
  for (const [i, to] of path.slice(1).entries()) {
    const from = path[i]!;
    for (let step = 1; step <= 10; step++) {
      await send('touchMove', [
        from[0] + ((to[0] - from[0]) * step) / 10,
        from[1] + ((to[1] - from[1]) * step) / 10
      ]);
      await page.waitForTimeout(16);
    }
  }
  // At rest before it lifts, so nothing scrolls on.
  await page.waitForTimeout(150);
  await send('touchEnd');
}

async function openCard(page: Page) {
  await open(page, VIDEO_EPISODE);
  await start(page);
  const island = page.locator('#player');
  await island.locator('.island-name').click();
  await expect(island).toHaveAttribute('data-state', 'card');
  await expect(island).not.toHaveAttribute('data-moving');
  return island;
}

const playhead = (page: Page) => media(page).evaluate((video) => (video as HTMLVideoElement).currentTime);

test('a swipe that scrolls the card from the seek bar leaves the playhead; a tap and a drag seek', async ({
  page,
  browserName
}) => {
  test.skip(browserName !== 'chromium', 'real touches need Chromium');
  const island = await openCard(page);
  const before = await playhead(page);
  const bar = (await island.locator('.scrubber').boundingBox())!;
  const y = bar.y + bar.height / 2;
  const at = (share: number) => bar.x + bar.width * share;

  await finger(page, [[at(0.7), y], [at(0.7), y - 200]]);
  await expect.poll(() => island.evaluate((card) => card.scrollTop)).toBeGreaterThan(100);
  expect(Math.abs((await playhead(page)) - before)).toBeLessThan(1);
  await expect(page.locator('.scrub-preview')).not.toHaveAttribute('data-open');

  await island.evaluate((card) => (card.scrollTop = 0));
  // (The media is five minutes long.)
  await finger(page, [[at(0.5), y]]);
  await expect.poll(() => playhead(page)).toBeGreaterThan(130);
  expect(await playhead(page)).toBeLessThan(170);

  await finger(page, [[at(0.5), y], [at(0.8), y]]);
  await expect.poll(() => playhead(page)).toBeGreaterThan(215);
  expect(await playhead(page)).toBeLessThan(265);
});

test('a swipe from a cover scrolls the card; held first, the cover drags; a tap still queues', async ({
  page,
  browserName
}) => {
  test.skip(browserName !== 'chromium', 'real touches need Chromium');
  const island = await openCard(page);
  const cover = island.locator('.tile[data-slot="--slot-s0"]');
  await expect(cover).toBeVisible({ timeout: 15_000 });
  const center = async (selector: string): Promise<[number, number]> => {
    const box = (await island.locator(selector).boundingBox())!;
    return [box.x + box.width / 2, box.y + box.height / 2];
  };
  const queued = () =>
    page.evaluate(() => JSON.parse(localStorage.getItem('starpod:queue')!).map(({ id }: { id: string }) => id));

  await island.locator('.board-shelf').evaluate((tray) => tray.scrollIntoView({ block: 'center' }));
  const scrolled = await island.evaluate((card) => card.scrollTop);
  const [x, y] = await center('.slot[data-slot="--slot-s0"]');
  await finger(page, [[x, y], [x, y + 200]]);
  await expect.poll(() => island.evaluate((card) => card.scrollTop)).toBeLessThan(scrolled - 100);
  expect(await queued()).toEqual([]);

  await island.locator('.board-next').evaluate((tray) => tray.scrollIntoView({ block: 'start' }));
  const id = await cover.getAttribute('data-id');
  await finger(page, [await center('.slot[data-slot="--slot-s0"]'), await center('.slot[data-slot="--slot-drop"]')], {
    hold: 600
  });
  await expect.poll(queued).toEqual([id]);

  const next = await cover.getAttribute('data-id');
  await expect
    .poll(() => cover.locator('.tile-face').evaluate((face) => face.getAnimations().length))
    .toBe(0);
  await finger(page, [await center('.slot[data-slot="--slot-s0"]')]);
  await expect.poll(queued).toEqual([next, id]);
});

test('the closing card keeps its picture whole, its words their size, and stays over the page', async ({
  page
}) => {
  await open(page, VIDEO_EPISODE);
  await start(page);
  const island = page.locator('#player');
  await island.locator('.island-name').click();
  await expect(island).toHaveAttribute('data-state', 'card');
  await expect(island).not.toHaveAttribute('data-moving');
  // Its first frames on the way down, while its parts are still the card's size:
  // the one it starts from, and those drawn while it travels. A slow machine
  // may draw so few that the journey ends among them.
  const frames = await page.evaluate(async () => {
    const player = document.querySelector<HTMLElement>('#player')!;
    const box = (selector: string) => player.querySelector(selector)!.getBoundingClientRect();
    const seen: Array<{ gap: number; type: number; layer: number; moving: boolean }> = [];
    const look = () => {
      const [art, picture] = [box('.island-art'), box('.island-art > div')];
      const name = player.querySelector<HTMLElement>('.island-name')!;
      seen.push({
        gap: Math.max(art.width - picture.width, art.height - picture.height),
        type: name.getBoundingClientRect().height / name.offsetHeight,
        layer: Number(getComputedStyle(player).zIndex),
        moving: player.hasAttribute('data-moving')
      });
    };
    player.querySelector<HTMLElement>('.island-close button')!.click();
    look();
    for (let i = 0; i < 4; i++) {
      await new Promise(requestAnimationFrame);
      look();
    }
    return seen;
  });
  expect(frames[0].moving).toBe(true);
  for (const { gap, type, layer, moving } of frames) {
    expect(gap).toBeLessThan(1);
    expect(type).toBeCloseTo(1, 1);
    if (moving) {
      expect(layer).toBe(60);
    }
  }
});
