import { featured } from '../fixture-site/feed/episodes';
import { expect, test } from './fixture';

const { hero } = featured;

test('a view switch turned round midway keeps the cards moving at the speed they had', async ({
  page
}) => {
  await page.goto('/');
  await expect(page.locator('.xp-list')).toHaveAttribute('data-view', 'grid');
  await page.locator('label:has(input[name=view][value=list])').click();
  await expect(page.locator('.xp-list')).toHaveAttribute('data-view', 'list');
  await page.locator('label:has(input[name=view][value=grid])').click();
  await expect(page.locator('.xp-card[data-flying]')).toHaveCount(0);
  await page
    .locator('.xp-list')
    .evaluate((list) => list.scrollIntoView({ block: 'start' }));
  await expect(page.locator('.xp-card .xp-art').first()).toBeInViewport();

  // At a twentieth of its speed, so a slow machine still draws the first flight.
  const { before, after } = await page.evaluate(async () => {
    document.documentElement.style.setProperty('--slomo', '20');
    const frame = () =>
      new Promise<number>((resolve) => requestAnimationFrame(resolve));
    const pick = (view: string) =>
      document
        .querySelector<HTMLInputElement>(`input[name=view][value=${view}]`)!
        .click();
    const arts = [
      ...document.querySelectorAll<HTMLElement>('.xp-card .xp-art')
    ].filter((art) => {
      const box = art.getBoundingClientRect();
      return box.width > 0 && box.bottom > 0 && box.top < innerHeight;
    });
    // Where each is drawn, clear of the page moving under it.
    const read = () =>
      arts.map((art) => new DOMMatrix(getComputedStyle(art).transform));
    const speeds = (
      [t0, a]: [number, Array<DOMMatrix>],
      [t1, b]: [number, Array<DOMMatrix>]
    ) =>
      a.map((m, i) => [
        (b[i]!.e - m.e) / (t1 - t0),
        (b[i]!.f - m.f) / (t1 - t0)
      ]);

    pick('list');
    const start = await frame();
    let last: [number, Array<DOMMatrix>] = [start, read()];
    let now = last;
    while (now[0] - start < 1500 || now[0] === last[0]) {
      last = now;
      now = [await frame(), read()];
    }
    const before = speeds(last, now);
    pick('grid');
    // Step the new flight's clock by hand: a browser can be 200ms into it
    // before it draws the first frame.
    const at = (ms: number): [number, Array<DOMMatrix>] => {
      for (const animation of arts.flatMap((art) => art.getAnimations())) {
        animation.pause();
        animation.currentTime = ms;
      }
      return [ms, read()];
    };
    return { before, after: speeds(at(0), at(100)) };
  });

  const size = ([x, y]: Array<number>) => Math.hypot(x!, y!);
  const fastest = before.reduce(
    (best, speed, i) => (size(speed) > size(before[best]!) ? i : best),
    0
  );
  const [was, is] = [before[fastest]!, after[fastest]!];
  expect(size(was)).toBeGreaterThan(0.05);
  // A flight that starts over is off by all of its speed, and more: it heads
  // straight back. (One that keeps it reads up to 0.6 off where frames are
  // slow: both speeds are averages over a stretch of the flight.)
  expect(Math.hypot(is[0]! - was[0]!, is[1]! - was[1]!)).toBeLessThan(
    size(was) * 0.75
  );
});

test('the picture goes to the corner it is flicked at, without being dragged there', async ({
  page
}) => {
  test.slow();
  await page.goto(hero.path);
  await page.locator('.stage-play').first().click();
  const media = page.locator('video.starpod-media');
  await expect
    .poll(
      () => media.evaluate((video) => (video as HTMLVideoElement).currentTime),
      { timeout: 15_000 }
    )
    .toBeGreaterThan(0);
  await page.mouse.wheel(0, 1200);
  const picture = page.locator('[data-player-media]');
  await expect(picture).toHaveAttribute('data-station', 'corner', {
    timeout: 20_000
  });
  await expect(picture).toHaveAttribute('data-corner', 'se');

  const flyer = page.locator('.player-media-box');
  const landed = () =>
    expect
      .poll(() => flyer.evaluate((el) => el.getAnimations().length), {
        timeout: 20_000
      })
      .toBe(0);
  const room = (await page.locator('[data-player-room]').boundingBox())!;
  const middle = room.x + room.width / 2;
  // Drag it left, stopping short of the middle.
  const drag = async () => {
    await landed();
    const box = (await flyer.boundingBox())!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    const travel = x - middle - 30;
    expect(travel).toBeGreaterThan(100);
    await page.mouse.move(x, y);
    await page.mouse.down();
    for (let step = 1; step <= 6; step++) {
      await page.mouse.move(x - (travel * step) / 6, y);
    }
  };

  // Let go after a rest, it goes back to the corner it is nearest.
  await drag();
  await expect(picture).toHaveAttribute('data-held', '');
  await page.waitForTimeout(200);
  await page.mouse.up();
  await expect(picture).not.toHaveAttribute('data-held');
  await expect(picture).toHaveAttribute('data-corner', 'se');

  // (Again if a slow machine took the last move and the release too far apart,
  // which is a rest.)
  await expect(async () => {
    await drag();
    await page.mouse.up();
    await expect(picture).toHaveAttribute('data-corner', 'sw', {
      timeout: 1000
    });
  }).toPass({ timeout: 30_000 });
});

test('a flight turned round leaves no animation behind', async ({
  page,
  browserName
}) => {
  test.skip(browserName !== 'chromium', 'only Chromium counts its objects');
  await page.goto('/');
  await expect(page.locator('[data-explorer][data-live]')).toBeAttached();
  const client = await page.context().newCDPSession(page);
  const count = async () => {
    await client.send('HeapProfiler.collectGarbage');
    const { result } = await client.send('Runtime.evaluate', {
      expression: 'Animation.prototype'
    });
    const { objects } = await client.send('Runtime.queryObjects', {
      prototypeObjectId: result.objectId!
    });
    const { result: length } = await client.send('Runtime.callFunctionOn', {
      objectId: objects.objectId!,
      functionDeclaration:
        'function () { return this.filter((a) => !Object.hasOwn(a, "constructor") && a.playState === "paused").length; }',
      returnByValue: true
    });
    return length.value as number;
  };
  const before = await count();
  // Each turned round well before it lands.
  await page.evaluate(async () => {
    document.querySelector('.xp-list')!.scrollIntoView({ block: 'start' });
    for (let i = 0; i < 12; i++) {
      document
        .querySelector<HTMLInputElement>(
          `input[name=view][value=${i % 2 ? 'grid' : 'list'}]`
        )!
        .click();
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  });
  await expect(page.locator('.xp-card[data-flying]')).toHaveCount(0);
  expect((await count()) - before).toBeLessThan(5);
});

test('a view switch turned round leaves no copies of titles that had not shown yet', async ({
  page
}) => {
  await page.goto('/');
  await expect(page.locator('[data-explorer][data-live]')).toBeAttached();
  await page
    .locator('.xp-list')
    .evaluate((list) => list.scrollIntoView({ block: 'start' }));
  const copies = await page.evaluate(async () => {
    document.documentElement.style.setProperty('--slomo', '20');
    const pick = (view: string) =>
      document
        .querySelector<HTMLInputElement>(`input[name=view][value=${view}]`)!
        .click();
    const of = (view: string) =>
      document.querySelectorAll(`.xp-fading-text[data-view=${view}] .xp-text`)
        .length;
    pick('list');
    await new Promise((resolve) => setTimeout(resolve, 300));
    pick('grid');
    return { grid: of('grid'), list: of('list') };
  });
  expect(copies.grid).toBeGreaterThan(0);
  expect(copies.list).toBe(0);
});
