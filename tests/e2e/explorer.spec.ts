import { type Locator, type Page } from '@playwright/test';

import { episodes, hosts } from '../fixture-site/feed/episodes';
import { expect, rendered, test } from './fixture';

/*
  The home page's explorer: everything happens in the page (no reload), and
  the state lives in the URL query. These mostly check what the cards say
  about themselves rather than fixed numbers, so they hold for any feed.
*/

const cards = (page: Page) => page.locator('.xp-card:not([hidden])');

/** What every shown card a reader meets carries, in the order shown (a sort
    may set `order` rather than move them; a card fading out where it stood
    is inert until it parks). */
const shown = (page: Page) =>
  page.locator('.xp-card:not([hidden], [inert])').evaluateAll((items) =>
    items
      .map((li, dom) => ({
        li,
        rank: Number((li as HTMLElement).style.order || dom)
      }))
      .sort((a, b) => a.rank - b.rank)
      .map(({ li }) => ({
        duration: Number((li as HTMLElement).dataset.duration),
        index: Number((li as HTMLElement).dataset.index),
        people: (li as HTMLElement).dataset.people ?? '',
        title: li.querySelector('.xp-title')!.textContent!.trim(),
        video: (li as HTMLElement).dataset.video !== undefined,
        year: (li as HTMLElement).dataset.year
      }))
  );

/** Where the page is scrolled to, once it has come to rest and the router has
    noted it in history (for the way back). Read in the page's own frames: a
    smooth scroll only sets off with the next one, and CI's WebKit draws only
    a few a second. */
const rested = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        let last = NaN;
        let since = 0;
        const look = (now: number) => {
          const at = Math.round(scrollY);
          const noted = Math.round(history.state?.scrollY ?? scrollY);
          if (at !== last) {
            last = at;
            since = now;
            // (Give or take a pixel's rounding.)
          } else if (now - since >= 100 && Math.abs(at - noted) <= 1) {
            resolve(at);
            return;
          }
          requestAnimationFrame(look);
        };
        requestAnimationFrame(look);
      })
  );

/** The back catalog's oldest year, a year menu choice. */
const oldestYear = episodes
  .map(({ published }) => published.slice(0, 4))
  .sort()[0];

const count = (page: Page) => page.locator('[data-xp-shown]');

async function pick(page: Page, menu: string, value: string) {
  await page.locator(`[popovertarget="${menu}"]`).click();
  await page.locator(`#${menu} label:has(input[value="${value}"])`).click();
  await expect(page.locator(`#${menu}`)).not.toBeVisible();
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('[data-explorer][data-live]')).toBeAttached();
});

test('opens on the latest episode, ready to play', async ({ page }) => {
  const hero = page.locator('.xp-hero');
  const first = (await shown(page))[0]!;
  await expect(hero.locator('.xp-hero-title')).toHaveText(first.title);
  await expect(
    hero.getByRole('button', { name: 'Play episode', exact: true })
  ).toBeVisible();
});

test('searches titles and descriptions as you type', async ({ page }) => {
  const total = await cards(page).count();
  await page.getByRole('searchbox', { name: 'Filter episodes' }).fill('css');
  await expect(page).toHaveURL(/#q=css$/);
  const results = await cards(page).count();
  expect(results).toBeGreaterThan(0);
  expect(results).toBeLessThan(total);
  await expect(count(page)).toHaveText(String(results));
  for (const text of await cards(page).allTextContents()) {
    expect(text.toLowerCase()).toContain('css');
  }
});

test('leaves the search box holding what was typed', async ({ page }) => {
  // Every time the page itself sets the box, with what the box held then.
  await page.evaluate(() => {
    const { get, set } = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      'value'
    )!;
    const writes: Array<{ from: string; to: string }> = [];
    (window as unknown as { writes: typeof writes }).writes = writes;
    Object.defineProperty(HTMLInputElement.prototype, 'value', {
      configurable: true,
      get,
      set(this: HTMLInputElement, value: string) {
        if (this.name === 'q' && this.closest('[data-xp-bar]')) {
          writes.push({ from: get!.call(this), to: value });
        }
        set!.call(this, value);
      }
    });
  });
  const writes = () =>
    page.evaluate(
      () =>
        (window as unknown as { writes: Array<{ from: string; to: string }> })
          .writes
    );
  const box = page.getByRole('searchbox', { name: 'Filter episodes' });
  await box.pressSequentially('javascript');
  await expect(page).toHaveURL(/#q=javascript$/);
  await expect(box).toHaveValue('javascript');
  expect((await writes()).filter(({ from, to }) => from !== to)).toEqual([]);
  // The log does see the page set the box: a reset empties it.
  await page.getByRole('button', { name: 'Reset' }).click();
  await expect(box).toHaveValue('');
  expect(await writes()).toContainEqual({ from: 'javascript', to: '' });
});

test('keeps the typed words when a filter changes before they apply', async ({
  page
}) => {
  // In one task, so the filter changes before the search's frame runs.
  await page.evaluate(() => {
    const bar = document.querySelector('[data-xp-bar]')!;
    const search = bar.querySelector<HTMLInputElement>('input[name=q]')!;
    search.value = 'css';
    search.dispatchEvent(new Event('input', { bubbles: true }));
    bar
      .querySelector<HTMLInputElement>('input[name=kind][value=video]')!
      .click();
  });
  await expect(page).toHaveURL(/#q=css&kind=video$/);
  await expect(
    page.getByRole('searchbox', { name: 'Filter episodes' })
  ).toHaveValue('css');
  const results = await shown(page);
  expect(results.every((card) => card.video)).toBe(true);
});

test('filters by video and audio', async ({ page }) => {
  await page.locator('label:has(input[name=kind][value=video])').click();
  await expect(page).toHaveURL(/#kind=video$/);
  const videos = await shown(page);
  expect(videos.length).toBeGreaterThan(0);
  expect(videos.every((card) => card.video)).toBe(true);

  await page.locator('label:has(input[name=kind][value=audio])').click();
  await expect(page).toHaveURL(/#kind=audio$/);
  const audio = await shown(page);
  expect(audio.length).toBeGreaterThan(0);
  expect(audio.every((card) => !card.video)).toBe(true);
});

test('filters by year', async ({ page }) => {
  await pick(page, 'xp-year', oldestYear);
  await expect(page).toHaveURL(new RegExp(`#year=${oldestYear}$`));
  await expect(page.locator('[data-xp-label="year"]')).toHaveText(oldestYear);
  const results = await shown(page);
  expect(results.length).toBeGreaterThan(0);
  expect(results.every((card) => card.year === oldestYear)).toBe(true);
});

test('a set filter turns solid, and its × clears it', async ({ page }) => {
  const year = page.locator('[popovertarget="xp-year"]');
  const clear = page.getByRole('button', { name: 'Clear year filter' });
  await expect(clear).toBeHidden();
  await pick(page, 'xp-year', oldestYear);
  await expect(year).toHaveAttribute('data-on', '');
  await clear.click();
  await expect(page).toHaveURL(/\/#all$/);
  await expect(page.locator('[data-xp-label="year"]')).toHaveText('Any');
  await expect(year).not.toHaveAttribute('data-on', '');
  await expect(clear).toBeHidden();
  await expect(year).toBeFocused();
});

test("a filter chip's value turns with the chip, never dark on dark", async ({ page }) => {
  await pick(page, 'xp-year', oldestYear!);
  const chip = page.locator('[popovertarget="xp-year"]');
  // (Its lightness, first in oklch and in the oklab a transition gives.)
  const lightness = (color: string) => Number(color.match(/[\d.]+/)![0]);
  const value = () => chip.evaluate((el) => getComputedStyle(el.querySelector('b')!).color);
  await expect.poll(async () => lightness(await value())).toBeGreaterThan(0.9);
  // The value as the clear begins: still near the color it had.
  const after = await chip.evaluate((el) => {
    document.querySelector<HTMLElement>('[data-xp-unset="year"]')!.click();
    return getComputedStyle(el.querySelector('b')!).color;
  });
  expect(lightness(after)).toBeGreaterThan(0.9);
});

test('a cleared filter lets go of its choice, so it can be chosen again', async ({
  page
}) => {
  const kind = (value: string) =>
    page.locator(`input[name=kind][value="${value}"]`);
  const choose = () =>
    page.locator('label:has(input[name=kind][value=video])').click();
  await choose();
  await expect(page).toHaveURL(/#kind=video$/);
  await page.getByRole('button', { name: 'Reset' }).click();
  await expect(page).toHaveURL(/#all$/);
  await expect(kind('')).toBeChecked();
  await choose();
  await expect(page).toHaveURL(/#kind=video$/);
  await page.goBack();
  await expect(page).toHaveURL(/#all$/);
  await expect(kind('')).toBeChecked();

  // Year and With, by their own ×.
  const person = await page
    .locator('#xp-people input:not([value=""])')
    .first()
    .getAttribute('value');
  for (const [menu, value, clear] of [
    ['xp-year', oldestYear!, 'Clear year filter'],
    ['xp-people', person!, 'Clear person filter']
  ] as const) {
    await pick(page, menu, value);
    await page.getByRole('button', { name: clear }).click();
    await expect(page.locator(`#${menu} input[value=""]`)).toBeChecked();
    await pick(page, menu, value);
    await expect(page).toHaveURL(new RegExp(`=${value}$`));
    await page.getByRole('button', { name: clear }).click();
  }
});

test('arrow keys walk a menu, and Space or Enter settles it', async ({
  page
}) => {
  for (const id of ['xp-year', 'xp-people', 'xp-sort']) {
    const menu = page.locator(`#${id}`);
    const chip = page.locator(`[popovertarget="${id}"]`);
    const choice = (n: number) => menu.locator('input').nth(n);
    await chip.focus();
    await page.keyboard.press('Enter');
    await expect(choice(0)).toBeFocused();
    for (const n of [1, 2]) {
      await page.keyboard.press('ArrowDown');
      await expect(choice(n)).toBeFocused();
      await expect(choice(n)).toBeChecked();
      await expect(menu).toBeVisible();
    }
    await page.keyboard.press('Space');
    await expect(menu).toBeHidden();
    await expect(chip).toBeFocused();

    await page.keyboard.press('Enter');
    await expect(choice(2)).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(choice(1)).toBeChecked();
    await page.keyboard.press('Enter');
    await expect(menu).toBeHidden();

    await chip.focus();
    await page.keyboard.press('Enter');
    await expect(choice(1)).toBeFocused();
    await page.keyboard.press('ArrowUp');
    await expect(menu).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(choice(0)).toBeChecked();
  }
});

test('every toolbar control is one height', async ({ page }) => {
  // (Polled: the chips arrive scaling up from 0.8 as the page loads.)
  await expect
    .poll(
      async () =>
        new Set(
          await page
            .locator(
              '.xp-search, .xp-seg, .xp-chips > .xp-filter > .xp-pick, .xp-sort'
            )
            .evaluateAll((items) =>
              items.map((item) => item.getBoundingClientRect().height)
            )
        )
    )
    .toEqual(new Set([40]));
});

test('filters by host or guest when the site has a cast', async ({ page }) => {
  const menu = page.locator('#xp-people');
  test.skip((await menu.count()) === 0, 'No cast for this site');
  const person = await menu
    .locator('input[value]:not([value=""])')
    .nth(3)
    .getAttribute('value');
  await pick(page, 'xp-people', person!);
  await expect(page).toHaveURL(new RegExp(`#guest=${person}$`));
  // The With chip wears their face.
  await expect(
    page.locator('[popovertarget="xp-people"] .person-face')
  ).toBeVisible();
  const results = await shown(page);
  expect(results.length).toBeGreaterThan(0);
  expect(
    results.every((card) => card.people.split(' ').includes(person!))
  ).toBe(true);
});

test('filters to the episodes you have started', async ({ page }) => {
  const id = await page.locator('.xp-card').nth(4).getAttribute('data-id');
  await page.evaluate(
    (key) => localStorage.setItem(key, '900'),
    `starpod:pos:${id}`
  );
  await page.reload();
  const chip = page.getByRole('button', { name: /In progress/ });
  await expect(chip).toBeVisible();
  await chip.click();
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
  await expect(page).toHaveURL(/#progress=1$/);
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page).first()).toHaveAttribute('data-id', id!);
});

test('sorts newest, oldest, longest and shortest', async ({ page }) => {
  // Four trips through the sort menu; give it room on a busy dev server.
  test.slow();
  const order = async () => (await shown(page)).slice(0, 12);

  await pick(page, 'xp-sort', 'oldest');
  await expect(page).toHaveURL(/#sort=oldest$/);
  let results = await order();
  expect(results.map((card) => card.index)).toEqual(
    [...results].sort((a, b) => b.index - a.index).map((card) => card.index)
  );

  await pick(page, 'xp-sort', 'longest');
  results = await order();
  expect(results.map((card) => card.duration)).toEqual(
    [...results].map((card) => card.duration).sort((a, b) => b - a)
  );

  await pick(page, 'xp-sort', 'shortest');
  results = await order();
  expect(results.map((card) => card.duration)).toEqual(
    [...results].map((card) => card.duration).sort((a, b) => a - b)
  );

  await pick(page, 'xp-sort', 'newest');
  await expect(page).toHaveURL(/\/#all$/);
  results = await order();
  expect(results.map((card) => card.index)).toEqual(results.map((_, i) => i));
});

/** Where the browser can open a parked block for find in page (hidden until
    found), only the cards around the viewport are in the grid. */
const windowed = (page: Page) =>
  page.evaluate(
    () =>
      'onbeforematch' in HTMLElement.prototype &&
      CSS.supports('grid-template-rows', 'subgrid')
  );

const parksInView = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('.xp-park:not([data-empty])')].some(
      (park) => {
        const box = park.getBoundingClientRect();
        return box.bottom > 0 && box.top < innerHeight;
      }
    )
  );

test('keeps only the cards around the viewport in the grid', async ({
  page
}) => {
  test.skip(!(await windowed(page)), 'Every card stays in the grid here');
  const total = await cards(page).count();
  const inGrid = page.locator('.xp-list > .xp-card:not([hidden])');
  await expect.poll(() => inGrid.count()).toBeLessThan(total / 2);
  const height = await page.evaluate(
    () => document.documentElement.scrollHeight
  );
  for (const at of [0.3, 0.7, 0.1]) {
    await page.evaluate(
      (at) => scrollTo(0, document.documentElement.scrollHeight * at),
      at
    );
    await expect.poll(() => parksInView(page)).toBe(false);
  }
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(
    height
  );
});

test('cards come in once as a filter clears, not again as the window settles', async ({
  page
}) => {
  test.skip(!(await windowed(page)), 'Every card stays in the grid here');
  await expect(page.locator('.xp-park')).toHaveCount(2);
  await page.evaluate(() => document.querySelector('.xp-stage')!.scrollIntoView({ behavior: 'instant' }));
  await pick(page, 'xp-year', oldestYear!);
  await page.waitForTimeout(1200);
  // How often each card on screen starts to come in, through the change.
  const starts = page.evaluate(
    () =>
      new Promise<Array<number>>((resolve) => {
        const seen = new Map<Element, number>();
        document.addEventListener('transitionrun', ({ target, propertyName }) => {
          const el = target as HTMLElement;
          if (el.matches('.xp-card[data-join]') && propertyName === 'opacity') {
            seen.set(el, (seen.get(el) ?? 0) + 1);
          }
        });
        setTimeout(() => resolve([...seen.values()]), 1500);
      })
  );
  await page.getByRole('button', { name: 'Clear year filter' }).click();
  const counts = await starts;
  expect(counts.length).toBeGreaterThan(0);
  expect(Math.max(...counts)).toBe(1);
});

test('cards leaving a cut fade where they stood, however far the page goes', async ({
  page,
  browserName
}) => {
  test.skip(browserName === 'firefox', 'Firefox has no transition for display: they leave at once');
  await page.evaluate(() =>
    scrollTo({
      top: document.querySelector('.xp-stage')!.getBoundingClientRect().top + scrollY + 1200,
      behavior: 'instant'
    })
  );
  // The window of cards follows the scroll.
  await expect
    .poll(() =>
      page.evaluate(() =>
        [...document.querySelectorAll('.xp-list > .xp-card:not([hidden]) .xp-art')].some((art) => {
          const { top } = art.getBoundingClientRect();
          return top > 0 && top < innerHeight;
        })
      )
    )
    .toBe(true);
  // The explorer has seen which cards are on screen.
  await rendered(page);
  // How far each leaving card's picture is from where it was, as it fades.
  const drift = await page.evaluate(
    () =>
      new Promise<Array<number>>((resolve) => {
        const place = (li: Element) => li.querySelector('.xp-art')!.getBoundingClientRect().top;
        const were = new Map(
          [...document.querySelectorAll('.xp-list > .xp-card:not([hidden])')]
            .filter((li) => place(li) > 0 && place(li) < innerHeight)
            .map((li) => [li, place(li)])
        );
        // At a twentieth of its speed, so a slow machine still sees the fade.
        document.documentElement.style.setProperty('--slomo', '20');
        // A year with none of them in it: they all leave.
        const seen = [...were.keys()].map((li) => (li as HTMLElement).dataset.year!);
        [...document.querySelectorAll<HTMLInputElement>('#xp-year input')]
          .find(({ value }) => value && !seen.includes(value))!
          .click();
        // (Part way through the fade; they shrink a little as they go.)
        setTimeout(
          () =>
            resolve(
              [...were]
                .filter(([li]) => li.matches('[data-exit]'))
                .map(([li, top]) => Math.abs(place(li) - top))
            ),
          120
        );
      })
  );
  expect(drift.length).toBeGreaterThan(0);
  expect(Math.max(...drift)).toBeLessThan(30);
});

test('keeps every card in its place as the window moves', async ({ page }) => {
  test.skip(!(await windowed(page)), 'Every card stays in the grid here');
  const place = (index?: string) =>
    page.evaluate((index) => {
      const card = index
        ? document.querySelector<HTMLElement>(
            `.xp-card[data-index="${index}"]`
          )!
        : [
            ...document.querySelectorAll<HTMLElement>('.xp-list > .xp-card')
          ].find((li) => li.getBoundingClientRect().top > 200)!;
      return {
        index: card.dataset.index!,
        top: Math.round(card.getBoundingClientRect().top + scrollY)
      };
    }, index);
  // Far enough down that eight screens back up stay among the cards.
  await page.evaluate(() =>
    scrollTo(0, document.documentElement.scrollHeight * 0.7)
  );
  await expect.poll(() => parksInView(page)).toBe(false);
  const before = await place();
  // Down, back past it to the top, and back: cards leave the grid and come
  // into it again from either side.
  for (const at of [0.95, 0.02, 0.7]) {
    await page.evaluate(
      (at) => scrollTo(0, document.documentElement.scrollHeight * at),
      at
    );
    await expect.poll(() => parksInView(page)).toBe(false);
  }
  expect(await place(before.index)).toEqual(before);
  // Back up a screen at a time: cards come into the grid above the ones
  // already there, and take their own places, in order.
  for (let i = 0; i < 8; i++) {
    await page.mouse.wheel(0, -450);
    await page.waitForTimeout(120);
  }
  await expect.poll(() => parksInView(page)).toBe(false);
  const seen = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.xp-list > .xp-card')]
      .map((li) => ({ li, box: li.getBoundingClientRect() }))
      .filter(({ box }) => box.bottom > 0 && box.top < innerHeight)
      .sort((a, b) => a.box.top - b.box.top || a.box.left - b.box.left)
      .map(({ li }) => Number(li.dataset.index))
  );
  expect(seen.length).toBeGreaterThan(3);
  expect(seen).toEqual([...seen].sort((a, b) => a - b));
});

test('finds a far card from a link into it', async ({ page }) => {
  test.skip(!(await windowed(page)), 'Every card stays in the grid here');
  await expect(page.locator('.xp-park[data-below] .xp-card')).not.toHaveCount(
    0
  );
  await page.evaluate(() => {
    const parked = [...document.querySelectorAll('.xp-park .xp-card')];
    parked[Math.floor(parked.length * 0.7)]!.querySelector('.xp-title a')!.id =
      'far-card';
    location.hash = 'far-card';
  });
  const link = page.locator('#far-card');
  await expect(link).toBeInViewport();
  await expect(page.locator('.xp-list > .xp-card:has(#far-card)')).toHaveCount(
    1
  );
  await expect.poll(() => parksInView(page)).toBe(false);
});

test('switches between grid and list', async ({ page }) => {
  const list = page.locator('.xp-list');
  await expect(list).toHaveAttribute('data-view', 'grid');
  await page.locator('label:has(input[name=view][value=list])').click();
  await expect(list).toHaveAttribute('data-view', 'list');
  await expect(page).toHaveURL(/#view=list$/);
  await page.locator('label:has(input[name=view][value=grid])').click();
  await expect(list).toHaveAttribute('data-view', 'grid');
  await expect(page).toHaveURL(/\/#all$/);
});

test('arrives filtered from a link, and steps back and forward', async ({
  page
}) => {
  await page.goto('/#q=ai&kind=audio&sort=oldest&view=list');
  await expect(page.locator('[data-explorer][data-live]')).toBeAttached();
  await expect(
    page.getByRole('searchbox', { name: 'Filter episodes' })
  ).toHaveValue('ai');
  await expect(page.locator('input[name=kind][value=audio]')).toBeChecked();
  await expect(page.locator('[data-xp-label="sort"]')).toHaveText(
    'Oldest first'
  );
  await expect(page.locator('.xp-list')).toHaveAttribute('data-view', 'list');
  const results = await shown(page);
  expect(results.every((card) => !card.video)).toBe(true);
  await expect(count(page)).toHaveText(String(results.length));

  await page.locator('label:has(input[name=view][value=grid])').click();
  await expect(page).toHaveURL(/#q=ai&kind=audio&sort=oldest$/);
  await page.goBack();
  await expect(page.locator('.xp-list')).toHaveAttribute('data-view', 'list');
  await page.goForward();
  await expect(page.locator('.xp-list')).toHaveAttribute('data-view', 'grid');

  await page.getByRole('button', { name: 'Reset' }).click();
  await expect(page).toHaveURL(/#sort=oldest$/);
  await expect(
    page.getByRole('searchbox', { name: 'Filter episodes' })
  ).toHaveValue('');
});

test('says so when nothing matches, and offers a way back', async ({
  page
}) => {
  await page
    .getByRole('searchbox', { name: 'Filter episodes' })
    .fill('zzqx nothing at all');
  await expect(cards(page)).toHaveCount(0);
  await expect(page.locator('[data-xp-empty]')).toBeVisible();
  await page.getByRole('button', { name: 'Show every episode' }).click();
  await expect(page.locator('[data-xp-empty]')).toBeHidden();
  await expect(cards(page)).toHaveCount(await page.locator('.xp-card').count());
});

test('a filter reset with a press leaves the keys to the page', async ({
  page
}) => {
  const box = page.getByRole('searchbox', { name: 'Filter episodes' });
  await page.locator('label:has(input[name=kind][value=video])').click();
  await page.getByRole('button', { name: 'Reset' }).click();
  await expect(page).toHaveURL(/#all$/);
  await expect(box).not.toBeFocused();
  // From the keyboard it goes on from the field.
  await page.locator('label:has(input[name=kind][value=video])').click();
  await page.getByRole('button', { name: 'Reset' }).press('Enter');
  await expect(box).toBeFocused();
});

test('clearing a filter typed at the top of the page stays by the results', async ({
  page
}) => {
  const box = page.getByRole('searchbox', { name: 'Filter episodes' });
  // With the first results peeking in under the hero.
  await page.setViewportSize({ width: 1280, height: 1000 });
  await box.fill(episodes.at(-2)!.title);
  await expect(page).toHaveURL(/#q=/);
  await expect(box).toBeFocused();
  await box.fill('');
  await expect(page).toHaveURL(/\/#all$/);
  await expect(cards(page)).toHaveCount(episodes.length);
  // Never past the first row: the newest episode is in view, or further down.
  const first = () =>
    page
      .locator('.xp-card[data-index="0"]')
      .evaluate((li) => Math.round(li.getBoundingClientRect().top));
  for (let i = 0; i < 5; i++) {
    expect(await first()).toBeGreaterThan(0);
    await page.waitForTimeout(150);
  }
});

/** How far the toolbar is from where it sticks, and the results' top. */
const toolbar = (page: Page) =>
  page.evaluate(() => {
    const bar = document.querySelector<HTMLElement>('[data-xp-bar]')!;
    return {
      off: Math.round(
        bar.getBoundingClientRect().top - parseFloat(getComputedStyle(bar).top)
      ),
      results: document.querySelector('.xp-list')!.getBoundingClientRect().top,
      half: innerHeight / 2
    };
  });

/** The results are in view: under the stuck toolbar, or as near as a short
    page goes. */
const showsResults = (page: Page) =>
  expect
    .poll(async () => {
      const { results, half } = await toolbar(page);
      return results < half;
    })
    .toBe(true);

test.describe('a filter set above the results', () => {
  test.use({ viewport: { width: 1440, height: 900 } });

  test('shows them as it is typed, with the focus kept', async ({ page }) => {
    expect((await toolbar(page)).results).toBeGreaterThan(450);
    const box = page.getByRole('searchbox', { name: 'Filter episodes' });
    // (Focused where it is, as a press would.)
    await box.evaluate((el) => el.focus({ preventScroll: true }));
    await page.keyboard.type('css', { delay: 80 });
    await showsResults(page);
    await expect(box).toBeFocused();
    await expect(box).toHaveValue('css');
    const at = await rested(page);
    // In view already, more typing leaves the page where it is.
    await page.keyboard.type(' c', { delay: 80 });
    expect(await rested(page)).toBeLessThanOrEqual(at);
  });

  for (const [width, height] of [
    [1440, 900],
    [390, 844]
  ] as const) {
    test(`typed quickly, leaves the first result in view at ${width}x${height}`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      const field = page.getByRole('searchbox', { name: 'Filter episodes' });
      await field.evaluate((el: HTMLElement) => el.focus({ preventScroll: true }));
      await page.keyboard.type('css', { delay: 100 });
      await expect(page).toHaveURL(/css/);
      await rested(page);
      const [bar, first] = await page.evaluate(() => [
        document.querySelector('[data-xp-bar]')!.getBoundingClientRect().bottom,
        Math.min(
          ...[...document.querySelectorAll('.xp-list .xp-card:not([hidden], [inert])')].map(
            (li) => li.getBoundingClientRect().top
          )
        )
      ]);
      expect(first).toBeGreaterThanOrEqual(bar! - 4);
      expect(first).toBeLessThan(height / 2);
    });
  }

  test('brings the toolbar all the way up on a phone, keys still landing', async ({
    page
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.evaluate(() => scrollTo(0, 0));
    await rested(page);
    await page
      .getByRole('searchbox', { name: 'Filter episodes' })
      .evaluate((el) => el.focus({ preventScroll: true }));
    await page.keyboard.type('css', { delay: 80 });
    await expect.poll(async () => (await toolbar(page)).off).toBe(0);
    // Scrolled down to, but in use: the other filters stay within reach.
    await rested(page);
    await expect(page.getByRole('button', { name: /^Year/ })).toBeVisible();
  });

  test('shows them from a face under the hero, and Back goes back up', async ({
    page
  }) => {
    // As the face of someone with no page of their own.
    const face = page.locator('.xp-hero-people a').first();
    await face.evaluate((link: HTMLAnchorElement, id) => (link.href = `/#guest=${id}`), hosts.ada.id);
    await face.click();
    await expect(page).toHaveURL(/#guest=/);
    await showsResults(page);
    await rested(page);
    expect((await toolbar(page)).off).toBe(0);
    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
    expect(await rested(page)).toBe(0);
    await page.goForward();
    await expect(page).toHaveURL(/#guest=/);
    await showsResults(page);
  });

  test('shows them on arrival, and leaves a reload at the top there', async ({
    page
  }) => {
    // Three arrivals, each up to 15s in CI's Firefox.
    test.slow();
    const person = await page
      .locator('#xp-people input:not([value=""])')
      .first()
      .getAttribute('value');
    const live = page.locator('[data-explorer][data-live]');
    // From another page of the site, and from outside it.
    await page.goto(`/people/${person}`);
    await page.locator(`a[href="/#guest=${person}"]`).first().click();
    await expect(page).toHaveURL(/\/#guest=/, { timeout: 15_000 });
    await expect(live).toBeAttached({ timeout: 15_000 });
    await showsResults(page);
    expect((await toolbar(page)).off).toBe(0);

    await page.goto('about:blank');
    await page.goto(`/#guest=${person}`);
    await expect(live).toBeAttached({ timeout: 15_000 });
    await showsResults(page);
    expect((await toolbar(page)).off).toBe(0);

    await page.evaluate(() => scrollTo(0, 0));
    await expect.poll(() => page.evaluate(() => history.state.scrollY)).toBe(0);
    // (Playwright's own reload is a new visit in Firefox.)
    await Promise.all([
      page.waitForEvent('load'),
      page.evaluate(() => location.reload())
    ]);
    await expect(live).toBeAttached({ timeout: 15_000 });
    expect(await rested(page)).toBe(0);
  });
});

test('Escape in the field clears it without moving the page', async ({
  page,
  browserName
}) => {
  test.skip(browserName !== 'chromium', 'Escape leaves the text here');
  const box = page.getByRole('searchbox', { name: 'Filter episodes' });
  await page.setViewportSize({ width: 1280, height: 1000 });
  await box.fill(episodes.at(-2)!.title);
  await expect(page).toHaveURL(/#q=/);
  await box.press('Escape');
  await expect(box).toHaveValue('');
  await expect(page).toHaveURL(/\/#all$/);
  expect(
    await page
      .locator('.xp-card[data-index="0"]')
      .evaluate((li) => li.getBoundingClientRect().top)
  ).toBeGreaterThan(0);
});

test('Reset and Show every episode leave the focus in the field', async ({
  page
}) => {
  const box = page.getByRole('searchbox', { name: 'Filter episodes' });
  for (const name of ['Reset', 'Show every episode']) {
    await box.fill('zzqx nothing at all');
    const button = page.getByRole('button', { name });
    await button.focus();
    await page.keyboard.press('Enter');
    await expect(button).toBeHidden();
    await expect(box).toBeFocused();
  }
});

/** The same place, give or take a pixel's rounding. */
const near = (at: number, from: number) =>
  expect(Math.abs(at - from)).toBeLessThanOrEqual(1);

/** On an episode's page, the archive gone. */
async function leaves(page: Page, path: string) {
  // (Client-side navigations take 5–9s in CI's Firefox under the suite's load.)
  await expect(page).toHaveURL(new RegExp(`${path}$`), { timeout: 15_000 });
  await expect(page.locator('[data-explorer]')).toHaveCount(0);
}
async function comesBack(page: Page) {
  await page.goBack();
  await expect(page.locator('[data-explorer][data-live]')).toBeAttached({
    timeout: 15_000
  });
}
const pathOf = async (card: Locator) =>
  (await card.locator('.xp-title a').getAttribute('href'))!;

for (const [where, part] of [
  ['artwork', '.xp-art'],
  ['title', '.xp-title a'],
  ['facts line', '.xp-facts']
] as const) {
  test(`one click on a card's ${where} opens the episode`, async ({ page }) => {
    const card = cards(page).nth(1);
    const path = await pathOf(card);
    await card.locator(part).click();
    await leaves(page, path);
  });
}

test("selecting a card's text does not open it", async ({ page }) => {
  const facts = cards(page).nth(1).locator('.xp-facts');
  await facts.scrollIntoViewIfNeeded();
  const box = (await facts.boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + 2, y);
  await page.mouse.down();
  await page.mouse.move(box.x + 90, y, { steps: 6 });
  await page.mouse.up();
  expect(await page.evaluate(() => String(getSelection()))).not.toBe('');
  // A press that opened the card would have started its page by now.
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator('[data-explorer]')).toBeAttached();
});

test("a card's artwork is a real link, and no second stop for the keyboard", async ({
  page,
  context
}) => {
  const card = cards(page).nth(1);
  const art = card.locator('.xp-art');
  const path = await pathOf(card);
  await expect(art).toHaveAttribute('href', path);
  await expect(art).toHaveAttribute('tabindex', '-1');
  await expect(card.getByRole('link')).toHaveCount(1);
  // Modifier keys open it beside the archive.
  const [tab] = await Promise.all([
    context.waitForEvent('page'),
    art.click({ modifiers: ['ControlOrMeta'] })
  ]);
  await expect(tab).toHaveURL(new RegExp(`${path}$`));
  await expect(page).toHaveURL(/\/$/);
});

test('the artwork morphs into the episode page, and home again', async ({
  page
}) => {
  // Two navigations, each up to 15s in CI's Firefox.
  test.slow();
  // What each side of a move has named, as it is captured.
  await page.evaluate(() => {
    const names: Array<Array<string>> = [];
    Object.assign(window, { names });
    const read = () =>
      names.push(
        [...document.querySelectorAll<HTMLElement>('.xp-card [data-vt-named]')].map(
          (el) => el.style.viewTransitionName
        )
      );
    document.addEventListener('astro:before-swap', read);
    document.addEventListener('astro:after-swap', read);
  });
  const names = () =>
    page.evaluate(() => (window as unknown as { names: Array<Array<string>> }).names);
  const card = cards(page).nth(1);
  const path = await pathOf(card);
  const slug = await card.getAttribute('data-vt');
  await card.locator('.xp-art').click();
  await leaves(page, path);
  await comesBack(page);
  const named = [`vt-art-${slug}`, `vt-${slug}`];
  expect(await names()).toEqual([named, [], [], named]);
});

test('an old address that opened an episode over the archive goes to its page', async ({
  page
}) => {
  test.slow();
  const path = await pathOf(cards(page).nth(12));
  const slug = path.slice(1);
  for (const hash of [`#open=${slug}`, `#kind=video&open=${slug}`]) {
    await page.goto('/about');
    await page.goto(`/${hash}`);
    await leaves(page, path);
    // It took the old address's place: Back doesn't return there.
    await page.goBack();
    await expect(page).toHaveURL(/\/about$/);
  }
  // From a link on the page too.
  await page.goto('/');
  await expect(page.locator('[data-explorer][data-live]')).toBeAttached();
  await page.evaluate((hash) => {
    location.hash = hash;
  }, `open=${slug}`);
  await leaves(page, path);
});

test('an old address opens its episode without stopping the one that plays', async ({ page }) => {
  test.slow();
  const path = await pathOf(cards(page).nth(12));
  const hash = `#open=${path.slice(1)}`;
  const playing = () =>
    page.evaluate(() => document.querySelector<HTMLVideoElement>('video.starpod-media')?.paused === false);
  const follow = (href: string) =>
    page.evaluate((href) => {
      const link = document.body.appendChild(document.createElement('a'));
      link.href = href;
      link.click();
    }, href);

  await page.locator('.xp-play').first().click();
  await expect.poll(playing).toBe(true);
  await page.evaluate(() => {
    const came: Array<string> = [];
    Object.assign(window, { same: true, came });
    document.addEventListener('astro:after-swap', () => came.push(location.pathname));
  });
  // On the archive's own page, and from another.
  // (Drawing this page as an episode plays, for one page change, takes WebKit up
  // to 6s on CI, which has no GPU.)
  for (const from of ['/', '/about']) {
    if (from !== '/') {
      await follow(from);
      await expect(page).toHaveURL(/\/about$/, { timeout: 15_000 });
    }
    await follow(`/${hash}`);
    await expect(page).toHaveURL(new RegExp(`${path}$`), { timeout: 15_000 });
    await expect(page.locator('[data-stage][data-variant="page"]')).toBeVisible();
    expect(await page.evaluate(() => (window as Window & { same?: boolean }).same)).toBe(true);
    await expect.poll(playing).toBe(true);
  }
  // From another page it is one page change, not the archive and then the episode.
  expect(await page.evaluate(() => (window as unknown as { came: Array<string> }).came)).toEqual([
    path,
    '/about',
    path
  ]);
  // Neither old address is in the way of Back.
  await page.goBack();
  await expect(page).toHaveURL(/\/about$/, { timeout: 15_000 });
});

test('an old address naming no episode, followed from another page, shows the archive', async ({
  page
}) => {
  test.slow();
  for (const slug of ['no-such-episode', 'about', '/example.com']) {
    await page.goto('/about');
    await page.evaluate((slug) => {
      const link = document.body.appendChild(document.createElement('a'));
      link.href = `/#open=${slug}`;
      link.click();
    }, slug);
    await expect(page.locator('[data-explorer][data-live]')).toBeAttached({ timeout: 15_000 });
    await expect(cards(page)).toHaveCount(episodes.length);
    expect(new URL(page.url()).pathname).toBe('/');
  }
});

test('an old address naming no episode shows the archive', async ({ page }) => {
  for (const hash of ['#open=no-such-episode', '#open=/example.com']) {
    await page.goto('about:blank');
    await page.goto(`/${hash}`);
    await expect(page.locator('[data-explorer][data-live]')).toBeAttached();
    await expect(cards(page)).toHaveCount(episodes.length);
  }
});

test('Back to an In progress cut drops an episode finished while it was open', async ({ page }) => {
  const ids = await page
    .locator('.xp-card')
    .evaluateAll((items) => items.slice(2, 4).map((li) => (li as HTMLElement).dataset.id!));
  await page.evaluate(
    (ids) => ids.forEach((id) => localStorage.setItem(`starpod:pos:${id}`, '900')),
    ids
  );
  await page.reload();
  await page.getByRole('button', { name: /In progress/ }).click();
  await expect(cards(page)).toHaveCount(2);
  const card = page.locator(`.xp-card[data-id="${ids[0]}"]`);
  const path = await pathOf(card);
  await card.locator('.xp-art').click();
  await leaves(page, path);
  // In another tab, say.
  await page.evaluate((id) => localStorage.setItem(`starpod:pos:${id}`, '0'), ids[0]!);
  await comesBack(page);
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page)).toHaveAttribute('data-id', ids[1]!);
});

test('carries cards through the sidebar glide without re-rendering them', async ({
  page
}) => {
  const toggle = page.locator('.rail-toggle').first();
  const glides = await page.evaluate(() =>
    CSS.supports('anchor-name', 'attr(data-a type(<custom-ident>))')
  );
  test.skip(
    !glides || !(await toggle.isVisible()),
    'The sidebar folds without a glide here'
  );
  await page.evaluate(() =>
    scrollTo(0, document.documentElement.scrollHeight * 0.4)
  );
  await expect.poll(() => parksInView(page)).toBe(false);
  await toggle.click();
  // Cards in view keep their containment (no flying mark, which renders a
  // card in full) and widen their clip to where their parts set out from.
  const marks = await page.evaluate(() => ({
    flying: document.querySelectorAll('.xp-card[data-flying]').length,
    wide: [...document.querySelectorAll<HTMLElement>('.xp-card')].filter((li) =>
      li.style.getPropertyValue('overflow-clip-margin')
    ).length
  }));
  expect(marks.flying).toBe(0);
  expect(marks.wide).toBeGreaterThan(0);
  await expect
    .poll(
      () =>
        page.evaluate(
          () =>
            [...document.querySelectorAll<HTMLElement>('.xp-card')].filter(
              (li) => li.style.getPropertyValue('overflow-clip-margin')
            ).length
        ),
      { timeout: 5000 }
    )
    .toBe(0);
  await toggle.click();
});

test('comes home from an episode already sized', async ({ page }) => {
  // Seen before the explorer starts on the way back (capture listeners on
  // the document run first).
  await page.evaluate(() =>
    document.addEventListener(
      'astro:after-swap',
      () => {
        (window as unknown as { sized?: boolean }).sized = document
          .querySelector('.xp-stage')
          ?.hasAttribute('data-sized');
      },
      { capture: true }
    )
  );
  const link = cards(page).nth(3).locator('.xp-title a');
  const href = (await link.getAttribute('href'))!;
  await link.click();
  // Client-side navigations take 5–9s in CI's Firefox under the suite's load.
  await page.waitForURL('**' + href, { timeout: 15_000 });
  await page.goBack();
  await expect(page.locator('[data-explorer][data-live]')).toBeAttached({
    timeout: 15_000
  });
  expect(
    await page.evaluate(() => (window as unknown as { sized?: boolean }).sized)
  ).toBe(true);
});

test('a card grows under the pointer, in the grid and the list, and is flat at rest', async ({
  page
}) => {
  const card = cards(page).nth(1);
  const art = card.locator('.xp-art');
  // The artwork's scale, as a number (1 at rest, however it is written).
  const scale = () =>
    art.evaluate((el) => {
      const value = getComputedStyle(el).scale;
      return value === 'none' ? 1 : Number(value.split(' ')[0]);
    });
  const hover = await page.evaluate(
    () =>
      matchMedia('(hover: hover) and (prefers-reduced-motion: no-preference)')
        .matches
  );
  await expect.poll(scale).toBe(1);
  await art.hover();
  await expect.poll(scale).toBe(hover ? 1.06 : 1);
  await page.mouse.move(5, 5);
  await expect.poll(scale).toBe(1);
  // A list row's thumb grows by more, so it reads at its size.
  await page.locator('label:has(input[name=view][value=list])').click();
  await expect(page.locator('.xp-list')).toHaveAttribute('data-view', 'list');
  await expect.poll(scale).toBe(1);
  await art.hover();
  await expect.poll(scale).toBe(hover ? 1.12 : 1);
  await page.mouse.move(5, 5);
  await expect.poll(scale).toBe(1);
  await page.locator('label:has(input[name=view][value=grid])').click();
  await expect(page.locator('.xp-list')).toHaveAttribute('data-view', 'grid');
  // No card in the wall is in 3D: no transform, perspective or 3D context
  // anywhere inside one.
  const deep = await page.evaluate(
    () =>
      [...document.querySelectorAll('.xp-list > .xp-card *')].filter((el) => {
        const style = getComputedStyle(el);
        return (
          style.perspective !== 'none' ||
          style.transformStyle === 'preserve-3d' ||
          /matrix3d/.test(style.transform) ||
          style.rotate !== 'none'
        );
      }).length
  );
  expect(deep).toBe(0);
});

test('finds a host or guest by name', async ({ page }) => {
  const menu = page.locator('#xp-people');
  test.skip((await menu.count()) === 0, 'No cast for this site');
  const option = menu.locator('label:has(input[value]:not([value=""]))').nth(3);
  const person = await option.locator('input').getAttribute('value');
  const name = (await option.locator('span:not([class])').textContent())!;
  await page
    .getByRole('searchbox', { name: 'Filter episodes' })
    .fill(name.toLowerCase());
  const results = await shown(page);
  const theirs = results.filter((card) =>
    card.people.split(' ').map(decodeURIComponent).includes(person!)
  );
  // Every episode they are on is found, whatever its description says.
  const all = await page
    .locator('.xp-card')
    .evaluateAll(
      (items, id) =>
        items.filter((li) =>
          ((li as HTMLElement).dataset.people ?? '')
            .split(' ')
            .map(decodeURIComponent)
            .includes(id)
        ).length,
      person!
    );
  expect(theirs.length).toBe(all);
});

test('keeps focus clear of the sticky toolbar', async ({ page }) => {
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight / 3));
  await expect(page.locator('[data-xp-bar]')).toBeInViewport();
  // Start from a card in the middle of the screen and back up through the
  // archive from the keyboard: once the page has scrolled, each focused
  // control is below the toolbar, never under it.
  await page.evaluate(() => {
    const middle = document
      .elementFromPoint(innerWidth / 2, innerHeight / 2)!
      .closest('.xp-card') as HTMLElement;
    middle.querySelector<HTMLElement>('.xp-title a')!.focus();
  });
  for (let i = 0; i < 12; i++) {
    await page.keyboard.press('Shift+Tab');
    await expect
      .poll(() =>
        page.evaluate(() => {
          const focused = document.activeElement!;
          if (!focused.closest('.xp-card')) {
            return true;
          }
          const bar = document.querySelector('[data-xp-bar]')!;
          return (
            focused.getBoundingClientRect().top >=
            bar.getBoundingClientRect().bottom - 1
          );
        })
      )
      .toBe(true);
  }
});

test('treats a filter the menus do not offer as no filter', async ({
  page
}) => {
  await page.goto('/#year=1899&guest=nobody-at-all');
  await expect(page.locator('[data-explorer][data-live]')).toBeAttached();
  await expect(page.locator('[data-xp-label="year"]')).toHaveText('Any');
  await expect(page.locator('[popovertarget="xp-year"]')).not.toHaveAttribute(
    'data-on',
    ''
  );
  await expect(cards(page)).toHaveCount(episodes.length);
});

test('hides the In progress chip once it is off and nothing is started', async ({
  page
}) => {
  const chip = page.locator('[data-xp-progress]');
  await page.goto('/#progress=1');
  await expect(page.locator('[data-explorer][data-live]')).toBeAttached();
  await expect(chip).toBeVisible();
  await chip.click();
  await expect(page).toHaveURL(/\/#all$/);
  await expect(chip).toBeHidden();
});

for (const view of ['grid', 'list']) {
  test(`returns to the same place in the ${view} from a card partly out of view`, async ({
    page
  }) => {
    test.slow();
    if (view === 'list') {
      await page.locator('label:has(input[name=view][value=list])').click();
      await expect(page).toHaveURL(/#view=list$/);
    }
    await page.evaluate(() =>
      scrollTo(0, document.documentElement.scrollHeight * 0.6)
    );
    await expect.poll(() => parksInView(page)).toBe(false);
    await rested(page);
    const index = await page.evaluate(() => {
      const bar = document.querySelector('[data-xp-bar]')!;
      const cards = [
        ...document.querySelectorAll<HTMLElement>('.xp-list > .xp-card')
      ];
      const under = bar.getBoundingClientRect().bottom;
      const card = cards.find(
        (li) => li.getBoundingClientRect().top > under + 60
      )!;
      // Its lower half under the toolbar.
      const box = card.getBoundingClientRect();
      scrollBy(0, box.top + box.height / 2 - under);
      return card.dataset.index!;
    });
    const from = await rested(page);
    await page
      .locator(`.xp-card[data-index="${index}"] .xp-art`)
      .evaluate((link: HTMLElement) => link.click());
    await expect(page).not.toHaveURL(/\/(#.*)?$/, { timeout: 15_000 });
    await expect(page.locator('[data-explorer]')).toHaveCount(0);
    await page.goBack();
    await expect(page.locator('[data-explorer][data-live]')).toBeAttached({
      timeout: 15_000
    });
    near(await rested(page), from);
  });
}

test('adds an episode to Up next from its card, and takes it out', async ({
  page,
  browserName
}) => {
  const card = cards(page).nth(1);
  const queue = card.locator('.xp-queue');
  const opacity = () =>
    queue.evaluate((el) => Number(getComputedStyle(el).opacity));
  const stored = () =>
    page.evaluate(() => localStorage.getItem('starpod:queue'));
  const id = (await card.getAttribute('data-id'))!;
  await expect(queue).toHaveAccessibleName(/^Up next, episode \d+: /);
  expect(await opacity()).toBe(0);
  await card.hover();
  await expect.poll(opacity).toBe(1);
  await queue.click();
  await expect(queue).toHaveAttribute('aria-pressed', 'true');
  await expect(queue).toHaveAttribute('title', 'Remove from Up next');
  expect(await stored()).toContain(id);
  await expect(page).toHaveURL(/\/$/);

  await page.mouse.move(5, 5);
  await card.getByRole('button', { name: /^Play episode/ }).focus();
  // (Safari's Tab skips buttons unless Option is held.)
  await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
  await expect(queue).toBeFocused();
  await expect.poll(opacity).toBe(1);
  await page.keyboard.press('Enter');
  await expect(queue).toHaveAttribute('aria-pressed', 'false');
  expect(await stored()).not.toContain(id);
});

test.describe('on a touch screen', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test('Up next shows in the list, and not over a tile’s art', async ({
    page,
    browserName
  }) => {
    test.skip(browserName !== 'chromium', 'Only Chromium can say it has no hover');
    const session = await page.context().newCDPSession(page);
    await session.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'hover', value: 'none' }]
    });
    const queue = cards(page).nth(1).locator('.xp-queue');
    await expect(queue).toBeHidden();
    await page.locator('label:has(input[name=view][value=list])').click();
    await expect(queue).toBeVisible();
    await expect(queue).toHaveCSS('opacity', '1');
    const box = (await queue.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
    await queue.tap();
    await expect(queue).toHaveAttribute('aria-pressed', 'true');
  });
});

test('plays an episode from its card', async ({ page }) => {
  const card = cards(page).nth(1);
  const title = (await shown(page))[1]!.title;
  // At rest the disc is plain markup; pressed, it plays its episode, and
  // the card gets the live control.
  await card.scrollIntoViewIfNeeded();
  await card.getByRole('button', { name: /^Play episode/ }).click();
  const dock = page.locator('.dock-controls');
  await expect(dock).toBeVisible();
  await expect(dock).toContainText(title);
  await expect(card).toHaveAttribute('data-current', '');
  await expect(
    card.getByRole('button', { name: /^Pause episode/ })
  ).toBeVisible();
});

test('a pause shows how far the episode got, and one near its start leaves the In progress cut', async ({
  page
}) => {
  const id = (await cards(page).nth(1).getAttribute('data-id'))!;
  const saved = () =>
    page.evaluate(
      (id) => Number(localStorage.getItem(`starpod:pos:${id}`)),
      id
    );
  await page.evaluate(
    (id) => localStorage.setItem(`starpod:pos:${id}`, '40'),
    id
  );
  await page.reload();
  const chip = page.locator('[data-xp-progress]');
  await chip.click();
  await expect(cards(page)).toHaveCount(1);
  const card = page.locator(`.xp-card[data-id="${id}"]`);
  const progress = () =>
    card.evaluate((li: HTMLElement) =>
      Number(li.style.getPropertyValue('--xp-progress'))
    );
  const before = await progress();
  await card.getByRole('button', { name: /^Play episode/ }).click();
  await expect
    .poll(() =>
      page
        .locator('.starpod-media')
        .evaluate((video: HTMLVideoElement) => video.currentTime)
    )
    .toBeGreaterThan(40);

  await page.keyboard.press('l');
  await expect.poll(saved).toBeGreaterThan(65);
  await page.keyboard.press('k');
  await expect(
    card.getByRole('button', { name: /^Play episode/ })
  ).toBeVisible();
  await expect.poll(progress).toBeGreaterThan(before * 1.5);

  // One at a time: each skip starts from where the last one landed.
  while ((await saved()) >= 30) {
    const from = await saved();
    await page.keyboard.press('j');
    await expect.poll(saved).toBeLessThan(from);
  }
  await expect(cards(page)).toHaveCount(0);
  await expect(chip).toContainText('0');
});

test("a title's last line shows its g and y whole, and none of a line it cuts", async ({ page }) => {
  // The font's descenders hang below its tight lines, where the title clips.
  await page.goto('/');
  const title = page.locator('.xp-title a').first();
  await expect(title).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const { cut, descender, nextLine } = await title.evaluate((link) => {
    const style = getComputedStyle(link);
    const text = document.createElement('canvas').getContext('2d')!;
    text.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const ink = text.measureText('dfghjklpqyT');
    const line = parseFloat(style.lineHeight);
    const { fontBoundingBoxAscent: ascent, fontBoundingBoxDescent: descent } = ink;
    const baseline = (line - ascent - descent) / 2 + ascent;
    // All from the bottom of the last line.
    return {
      cut: parseFloat(style.paddingBottom),
      descender: baseline + ink.actualBoundingBoxDescent - line,
      nextLine: baseline - ink.actualBoundingBoxAscent
    };
  });
  expect(cut).toBeGreaterThanOrEqual(descender);
  expect(cut).toBeLessThanOrEqual(nextLine);
});
