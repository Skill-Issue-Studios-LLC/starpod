import { featured, guests } from '../fixture-site/feed/episodes';
import { expect, rendered, test } from './fixture';

const { firstTimer, sections } = featured;

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

test('a guest link from an episode opens on the results, not the hero', async ({
  page
}) => {
  // On one episode only, so there is no page of theirs to go to instead.
  await page.goto(firstTimer.path);
  await page
    .locator('.stage .cast')
    .getByRole('link', { name: guests.priya.name })
    .click();
  await page.waitForURL(`**/#guest=${guests.priya.id}`);
  await expect(page.locator('[data-xp-bar]')).toBeInViewport();
  await expect(
    page.locator('.xp [data-episode-row]:visible').first()
  ).toBeInViewport();
});

test("the filter's placeholder isn't cut off by the count", async ({
  page
}) => {
  await page.goto('/');
  const box = page.getByRole('searchbox', { name: 'Filter episodes' });
  const count = page.locator('.xp-count');
  await expect(count).toBeHidden();
  expect(
    await box.evaluate((input: HTMLInputElement) => {
      const probe = document.createElement('span');
      probe.textContent = input.placeholder;
      probe.style.font = getComputedStyle(input).font;
      document.body.append(probe);
      const fits = probe.offsetWidth <= input.clientWidth;
      probe.remove();
      return fits;
    })
  ).toBe(true);
  await box.fill('a');
  await expect(count).toBeVisible();
  await box.fill('');
  await page.goto(`/#guest=${guests.casey.id}`);
  await expect(count).toBeVisible();
});

test("an episode's section links scroll under the tab bar", async ({ page }) => {
  await page.goto(sections.path);
  const tabs = page.locator('.tabbar');
  const links = page.locator('[data-ep-nav]');
  await links.evaluate((nav) => {
    const { bottom } = nav.getBoundingClientRect();
    scrollBy({ top: bottom - innerHeight + 8, behavior: 'instant' });
  });
  const box = (await links.boundingBox())!;
  const bar = (await tabs.boundingBox())!;
  expect(box.y).toBeGreaterThan(bar.y - box.height);
  expect(
    await tabs.evaluate((el) => {
      const { top, height } = el.getBoundingClientRect();
      return [0.1, 0.5, 0.9].map((share) =>
        el.contains(document.elementFromPoint(share * innerWidth, top + height / 2))
      );
    })
  ).toEqual([true, true, true]);
});

test("a long turn's timestamp never covers its words", async ({ page }) => {
  await page.goto(sections.path);
  const turn = page.locator('.transcript .ep-turn').first();
  // The fixture's turns are short: make one as long as a monologue.
  await turn.evaluate((el) => {
    el.dataset.long = '';
    el.querySelector('.ep-turn-text')!.textContent = 'Words upon words. '.repeat(60);
    scrollBy({
      top: el.getBoundingClientRect().top - innerHeight / 4,
      behavior: 'instant'
    });
  });
  for (let step = 0; step < 8; step++) {
    const [head, words] = await Promise.all([
      turn.locator('.ep-turn-head').boundingBox(),
      turn.locator('.ep-turn-text').boundingBox()
    ]);
    expect(head!.y + head!.height).toBeLessThanOrEqual(words!.y);
    await page.evaluate(() => scrollBy({ top: 40, behavior: 'instant' }));
    await rendered(page);
  }
});

test('the chip row fades at the edge it scrolls toward', async ({ page }) => {
  await page.goto('/');
  const chips = page.locator('.xp-chips');
  const fade = (side: '::before' | '::after') =>
    chips.evaluate(
      (row, pseudo) => Number(getComputedStyle(row, pseudo).opacity),
      side
    );
  const supported = await page.evaluate(
    () =>
      CSS.supports('container-type', 'scroll-state') ||
      CSS.supports('animation-timeline', 'scroll()')
  );
  test.skip(!supported, 'Neither scroll-state queries nor scroll timelines');
  await expect.poll(() => fade('::after')).toBe(1);
  await expect.poll(() => fade('::before')).toBe(0);
  await chips.evaluate((row) =>
    row.scrollTo({ left: row.scrollWidth, behavior: 'instant' })
  );
  await expect.poll(() => fade('::after')).toBe(0);
  await expect.poll(() => fade('::before')).toBe(1);
});

// The panel grows out of the tab at the bottom of the screen, where the
// keyboard opens. iOS scrolls the page to a field focused down there, which
// leaves the open panel off the top. No engine here has a keyboard to show
// that, so this checks where the field is each time it is focused.
test('search focuses its field in its open place, not on the tab', async ({
  page
}) => {
  await page.goto('/');
  await page.waitForSelector(
    'astro-island[component-url*="SearchDialog"]:not([ssr])',
    { state: 'attached' }
  );
  await page.evaluate(() => {
    const seen = window as Window & { focusedAt?: number[] };
    seen.focusedAt = [];
    const focus = HTMLElement.prototype.focus;
    HTMLElement.prototype.focus = function (options) {
      if (this.matches('.sp-box input')) {
        seen.focusedAt!.push(this.getBoundingClientRect().top);
      }
      focus.call(this, options);
    };
  });
  await page.locator('.tabbar [data-search-trigger]').click();
  const field = page.getByPlaceholder('Search episodes');
  await expect(field).toBeFocused();
  await page
    .locator('.sp-box')
    .evaluate((box) =>
      Promise.all(box.getAnimations().map((animation) => animation.finished))
    );
  await expect(field).toBeInViewport({ ratio: 1 });
  const { top, focusedAt } = await field.evaluate((input) => ({
    top: input.getBoundingClientRect().top,
    focusedAt: (window as Window & { focusedAt?: number[] }).focusedAt!
  }));
  expect(focusedAt.length).toBeGreaterThan(0);
  for (const at of focusedAt) expect(Math.abs(at - top)).toBeLessThan(1);
});

test('search rises straight up from the tab bar, and fades away', async ({
  page
}) => {
  await page.goto('/');
  await page.waitForSelector(
    'astro-island[component-url*="SearchDialog"]:not([ssr])',
    { state: 'attached' }
  );
  const boxes = await page.evaluate(async () => {
    document
      .querySelector<HTMLElement>('.tabbar [data-search-trigger]')!
      .click();
    const seen: Array<{ left: number; top: number; width: number }> = [];
    const start = performance.now();
    while (performance.now() - start < 800) {
      await new Promise(requestAnimationFrame);
      const box = document.querySelector('.sp-box');
      if (box) {
        const { left, top, width } = box.getBoundingClientRect();
        seen.push({ left, top, width });
      }
    }
    return seen;
  });
  const rest = boxes.at(-1)!;
  for (const { left, top, width } of boxes) {
    expect(left).toBeCloseTo(rest.left, 0);
    expect(width).toBeCloseTo(rest.width, 0);
    expect(top - rest.top).toBeGreaterThan(-1);
    expect(top - rest.top).toBeLessThan(17);
  }
  await expect(page.locator('.sp-box')).toHaveCSS('opacity', '1');
  await page.keyboard.press('Escape');
  await expect(page.locator('.sp-pal')).toHaveCount(0);
  // And it opens again.
  await page.locator('.tabbar [data-search-trigger]').click();
  await expect(page.getByPlaceholder('Search episodes')).toBeFocused();
  await expect(page.locator('.sp-box')).toHaveCSS('opacity', '1');
});

test.describe('on a touch screen', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('about:blank');
    test.skip(
      !(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)),
      'This browser reports a fine pointer'
    );
  });

  test('people and social links are 44px tall targets', async ({ page }) => {
    await page.goto(sections.path);
    for (const chip of await page.locator('.ep-hosted .person-chip').all()) {
      expect((await chip.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    await page.goto('/about');
    const lists = page.locator('.ab-host-links');
    await expect(lists.first()).toBeVisible();
    for (const list of await lists.all()) {
      await list.scrollIntoViewIfNeeded();
      // Narrow the list so each link wraps to its own row. The pill stays
      // 32px, and a tap 5px above or below it lands on that same link, never
      // on a neighbor whose tap area overlaps it.
      const reached = await list.evaluate((ul: HTMLElement) => {
        const links = [...ul.querySelectorAll('a')];
        ul.style.width = `${Math.max(...links.map((a) => a.offsetWidth)) + 1}px`;
        return links.map((a) => {
          const box = a.getBoundingClientRect();
          const x = box.left + box.width / 2;
          return [
            box.height,
            ...[box.top - 5, box.bottom + 5].map(
              (y) => document.elementFromPoint(x, y)?.closest('a') === a
            )
          ];
        });
      });
      for (const link of reached) expect(link).toEqual([32, true, true]);
    }
  });
});
