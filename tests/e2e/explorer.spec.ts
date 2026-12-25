import { type Page } from '@playwright/test';

import { episodes } from '../fixture-site/feed/episodes';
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

test('filters by season when the show has several', async ({ page }) => {
  const season = 2;
  await pick(page, 'xp-season', String(season));
  await expect(page).toHaveURL(new RegExp(`#season=${season}$`));
  await expect(page.locator('[popovertarget="xp-season"]')).toHaveText(
    /Season\s+2/
  );
  expect((await shown(page)).map((card) => card.title)).toEqual(
    episodes
      .filter((episode) => episode.season === season)
      .map((episode) => episode.title)
  );
  await page.getByRole('button', { name: 'Clear season filter' }).click();
  await expect(page.locator('[data-xp-label="season"]')).toHaveText('Any');
  await expect(page).toHaveURL(/#all$/);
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
      CSS.supports('position-anchor', '--x')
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
    await page.locator('.xp-hero-people a').first().click();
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
    await page.goto('/about');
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

/** Where a part is on screen, rounded to the pixel. */
const rect = (page: Page, selector: string) =>
  page.locator(selector).evaluate((el) => {
    const r = el.getBoundingClientRect();
    return [r.left, r.top, r.width].map(Math.round);
  });

test('opens a card in the close-up, its parts in their slots', async ({
  page,
  browserName
}) => {
  const card = cards(page).nth(2);
  const toggle = card.locator('.xp-art');
  await toggle.click();
  const explorer = page.locator('[data-explorer]');
  await expect(explorer).toHaveAttribute('data-open', '');
  await expect(card).toHaveAttribute('data-on', '');
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  // The artwork, facts line and title land in the close-up's own slots. Both
  // sides are measured on every poll: the close-up may still be settling.
  // Firefox resolves anchor(top) here about 2px above the slot it names, so
  // it gets that much room.
  const slack = browserName === 'firefox' ? 3 : 0;
  const lands = (part: string, slot: string) =>
    expect
      .poll(async () => {
        const [a, b] = await Promise.all([rect(page, part), rect(page, slot)]);
        return a.every((value, i) => Math.abs(value - b[i]!) <= slack)
          ? 'in its slot'
          : `${a} vs ${b}`;
      })
      .toBe('in its slot');
  await lands('.xp-card[data-on] .xp-art', '.xp-cu-art');
  await lands('.xp-card[data-on] .xp-title', '.xp-cu-title');
  // The detail column: the episode link, play, and Up next.
  const detail = card.locator('.xp-detail');
  await expect(
    detail.getByRole('link', { name: /Open episode/ })
  ).toBeVisible();
  await expect(detail.getByRole('button', { name: /Up next/ })).toBeVisible();
  await expect(
    card.getByRole('button', { name: /^Play episode/ })
  ).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(explorer).not.toHaveAttribute('data-open', '');
  await expect(card).not.toHaveAttribute('data-on', '');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(toggle).toBeFocused();
  await expect(detail).toBeHidden();
});

for (const [width, height] of [
  [1440, 780],
  [1100, 700]
] as const) {
  test(`keeps the close-up's actions in view at ${width}x${height}, however long its words`, async ({
    page
  }) => {
    await page.setViewportSize({ width, height });
    const card = cards(page).nth(2);
    await card.locator('.xp-desc').evaluate((desc) => {
      desc.textContent = 'A long story about fixtures and feeds. '.repeat(60);
    });
    await card.locator('.xp-art').click();
    const read = card.locator('.xp-read');
    for (const action of [
      card.getByRole('button', { name: /^Play episode/ }),
      card.getByRole('button', { name: /Up next/ }),
      card.getByRole('link', { name: /Open episode/ }),
      card.getByRole('button', { name: /^Close episode/ })
    ]) {
      // On top where it is, not only within the window.
      await expect
        .poll(() =>
          action.evaluate((el) => {
            const box = el.getBoundingClientRect();
            const hit = document.elementFromPoint(
              box.left + box.width / 2,
              box.bottom - 4
            );
            return el.contains(hit);
          })
        )
        .toBe(true);
    }
    // The words scroll, to the last of the people. WebKit's first frame after
    // the card opens puts back a scroll made before it, and on a slow machine
    // that frame can come late.
    await landed(page);
    await expect(async () => {
      await read.evaluate((el) => el.scrollTo(0, el.scrollHeight));
      await expect(card.locator('.xp-people > li').last()).toBeInViewport({ timeout: 1000 });
    }).toPass();
    expect(await read.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  });
}

test('steps through the results with the arrow keys', async ({ page }) => {
  await pick(page, 'xp-sort', 'oldest');
  const order = await shown(page);
  await cards(page)
    .filter({ hasText: order[3]!.title })
    .locator('.xp-art')
    .click();
  const on = page.locator('.xp-card[data-on]');
  await expect(on).toHaveAttribute('data-index', String(order[3]!.index));
  await page.keyboard.press('ArrowRight');
  await expect(on).toHaveAttribute('data-index', String(order[4]!.index));
  // Swapping mid-flight: the last key wins and only one card is open.
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await expect(on).toHaveAttribute('data-index', String(order[2]!.index));
  await expect(on).toHaveCount(1);
  // A cell of the filmstrip opens its episode too.
  const next = cards(page).filter({ hasText: order[5]!.title });
  await next.locator('.xp-art-box').click();
  await expect(next).toHaveAttribute('data-on', '');
});

/** The close-up's parts have landed, and stay where they are. */
const landed = (page: Page) =>
  expect(page.locator('.xp-card[data-on]:not([data-swap])')).toHaveCount(1);

/** The same place, give or take a pixel's rounding. */
const near = (at: number, from: number) =>
  expect(Math.abs(at - from)).toBeLessThanOrEqual(1);

/** Scroll a share of the way down the page, with a row of cards in the middle
    of the window: a card its edge cuts off is brought in when it takes focus. */
const scrollPartway = (page: Page, share: number) =>
  page.evaluate((share) => {
    const target = document.documentElement.scrollHeight * share;
    const off = (li: Element) => {
      const box = li.getBoundingClientRect();
      return scrollY + (box.top + box.bottom - innerHeight) / 2;
    };
    const [top] = [...document.querySelectorAll('.xp-list > .xp-card')]
      .map(off)
      .sort((a, b) => Math.abs(a - target) - Math.abs(b - target));
    scrollTo(0, top!);
  }, share);

/** Open a card partway down the archive. */
async function openPartway(page: Page) {
  await scrollPartway(page, 0.35);
  await expect.poll(() => parksInView(page)).toBe(false);
  const from = await rested(page);
  const index = await page.evaluate(() => {
    const art = document
      .elementFromPoint(innerWidth / 2, innerHeight * 0.6)!
      .closest<HTMLElement>('.xp-card')!;
    return art.dataset.index!;
  });
  await page
    .locator(`.xp-card[data-index="${index}"] .xp-art`)
    .evaluate((art: HTMLElement) => {
      art.focus({ preventScroll: true });
      art.click();
    });
  await expect(page.locator('.xp-card[data-on]')).toHaveAttribute(
    'data-index',
    index
  );
  return { from, index };
}

test('Back closes the close-up and returns the page as it was, and Forward opens it again', async ({
  page
}) => {
  await page.locator('label:has(input[name=kind][value=video])').click();
  await expect(page).toHaveURL(/#kind=video$/);
  const { from } = await openPartway(page);
  const on = page.locator('.xp-card[data-on]');
  await expect(page).toHaveURL(/#kind=video&open=/);
  const entries = await page.evaluate(() => history.length);
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('ArrowRight');
  }
  const stepped = (await on.getAttribute('data-index'))!;
  const slug = await on.locator('.xp-title a').getAttribute('href');
  await expect(page).toHaveURL(new RegExp(`open=${slug!.slice(1)}$`));
  expect(await page.evaluate(() => history.length)).toBe(entries);
  const strip = await rested(page);

  await page.goBack();
  await expect(on).toHaveCount(0);
  await expect(page).toHaveURL(/#kind=video$/);
  await expect(page.locator('input[name=kind][value=video]')).toBeChecked();
  near(await rested(page), from);
  expect(await parksInView(page)).toBe(false);

  await page.goForward();
  await expect(on).toHaveAttribute('data-index', stepped);
  near(await rested(page), strip);
  await page.goBack();
  await expect(on).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  await expect(page.locator('input[name=kind][value=""]')).toBeChecked();
});

/** Step to the next episode and go Back before the address says so. */
const stepAndBack = (page: Page) =>
  page.evaluate(() => {
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true })
    );
    const slug = document
      .querySelector('.xp-card[data-on] .xp-title a')!
      .getAttribute('href')!
      .slice(1);
    const from = location.hash;
    history.back();
    return { slug, from };
  });

test.describe('Back while the page still glides down to the close-up', () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  for (const gap of [80, 200]) {
    test(`returns to the top, ${gap}ms in`, async ({ page }) => {
      const box = (await cards(page).first().locator('.xp-art').boundingBox())!;
      await page.mouse.click(box.x + box.width / 2, Math.min(box.y + 20, 880));
      await page.waitForTimeout(gap);
      await page.goBack();
      await expect(page.locator('.xp-card[data-on]')).toHaveCount(0);
      expect(await rested(page)).toBeLessThanOrEqual(1);

      // Forward goes where the glide was going, not where it was cut short.
      await page.goForward();
      await expect(page.locator('.xp-card[data-on]')).toHaveCount(1);
      expect(await rested(page)).toBeGreaterThan(100);
      await expect(page.locator('.xp-card[data-on] .xp-art')).toBeInViewport({
        ratio: 0.9
      });
    });
  }

  test('Forward to a close-up left at the very top returns there', async ({
    page
  }) => {
    await cards(page).first().locator('.xp-art').click();
    await landed(page);
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect
      .poll(() => page.evaluate(() => history.state.scrollY))
      .toBe(0);
    await page.goBack();
    await expect(page.locator('.xp-card[data-on]')).toHaveCount(0);
    await rested(page);
    await page.goForward();
    await expect(page.locator('.xp-card[data-on]')).toHaveCount(1);
    expect(await rested(page)).toBeLessThanOrEqual(1);
  });
});

test('an episode stepped to just before Back is the one Forward opens', async ({
  page
}) => {
  const on = page.locator('.xp-card[data-on]');
  await cards(page).nth(1).locator('.xp-art').click();
  await expect(page).toHaveURL(/#open=/);
  await landed(page);
  const { slug, from } = await stepAndBack(page);
  expect(from).not.toContain(slug);
  await expect(on).toHaveCount(0);
  await expect(page).toHaveURL(/\/$/);

  await page.goForward();
  await expect(on.locator('.xp-title a')).toHaveAttribute('href', `/${slug}`);
  await expect(page).toHaveURL(new RegExp(`#open=${slug}$`));
  await page.goBack();
  await expect(on).toHaveCount(0);
  await expect(page).toHaveURL(/\/$/);
});

test('an episode stepped to just before Back to another page is not in its address', async ({
  page
}) => {
  const path = await cards(page)
    .nth(3)
    .locator('.xp-title a')
    .getAttribute('href');
  const on = page.locator('.xp-card[data-on]');
  await page.goto(path!);
  await page.evaluate((to) => {
    const link = document.createElement('a');
    link.href = to;
    document.body.append(link);
    link.click();
  }, `/#open=${path!.slice(1)}`);
  // (A page's arrival, like goto's: as long as the test has.)
  const arrived = () =>
    page.locator('[data-explorer][data-live]').waitFor({ state: 'attached' });
  await arrived();
  await landed(page);
  const { slug } = await stepAndBack(page);
  await expect(page.locator('[data-explorer]')).toHaveCount(0);
  // (Longer than the address waits to be written.)
  await page.waitForTimeout(400);
  expect(new URL(page.url()).hash).toBe('');
  expect(new URL(page.url()).pathname).toBe(path);

  await page.goForward();
  await arrived();
  await expect(on.locator('.xp-title a')).toHaveAttribute('href', `/${slug}`);
  await expect(page).toHaveURL(new RegExp(`#open=${slug}$`));
});

test('Back to an In progress cut leaves an episode finished since closed', async ({
  page
}) => {
  const [first, second] = await page
    .locator('.xp-card')
    .evaluateAll((items) =>
      items.slice(2, 4).map((li) => (li as HTMLElement).dataset.id!)
    );
  await page.evaluate(
    (ids) =>
      ids.forEach((id) => localStorage.setItem(`starpod:pos:${id}`, '900')),
    [first!, second!]
  );
  await page.reload();
  const chip = page.getByRole('button', { name: /In progress/ });
  await chip.click();
  await expect(cards(page)).toHaveCount(2);
  await page.locator(`.xp-card[data-id="${first}"] .xp-art`).click();
  await expect(page).toHaveURL(/#progress=1&open=/);
  await chip.click();
  await expect(page).toHaveURL(/#open=/);
  await page.evaluate(
    (id) => localStorage.setItem(`starpod:pos:${id}`, '0'),
    first!
  );
  await page.goBack();
  await expect(page).toHaveURL(/#progress=1&open=/);
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page)).toHaveAttribute('data-id', second!);
  await expect(page.locator('[data-explorer][data-open]')).toHaveCount(0);
  await expect(page.locator('.xp-card[data-on]')).toHaveCount(0);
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
  await page.locator(`.xp-card[data-id="${ids[0]}"] .xp-art`).click();
  await landed(page);
  // In another tab, say.
  await page.evaluate((id) => localStorage.setItem(`starpod:pos:${id}`, '0'), ids[0]!);
  await page.goBack();
  await expect(page.locator('.xp-card[data-on]')).toHaveCount(0);
  await expect(cards(page)).toHaveCount(1);
  await expect(cards(page)).toHaveAttribute('data-id', ids[1]!);
});

test('Back between two entries with one address keeps the episode of each', async ({ page }) => {
  const art = page.locator('.xp-card[data-video]:not([hidden]) .xp-art').first();
  await art.click();
  await landed(page);
  const opened = page.locator('.xp-card[data-on]');
  const id = await opened.getAttribute('data-id');
  const address = page.url();
  // Video and back to All: a second entry with the first one's address.
  const kind = (value: string) => page.locator(`label:has(input[name=kind][value="${value}"])`);
  await kind('video').click();
  await expect(page).toHaveURL(/kind=video/);
  await kind('').click();
  await expect(page).toHaveURL(address);
  await landed(page);
  await page.evaluate(() => {
    (document.activeElement as HTMLElement).blur();
    document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }));
    history.back();
  });
  await page.waitForTimeout(500);
  await expect(opened).toHaveAttribute('data-id', id!);
  expect(page.url()).toBe(address);
  await page.goForward();
  await expect(opened).not.toHaveAttribute('data-id', id!);
});

test('a reload at the top of the page, an episode open, stays there', async ({ page, browserName }) => {
  test.skip(browserName === 'firefox', 'Playwright reloads Firefox as a new visit, without its history');
  await cards(page).first().locator('.xp-art').click();
  await landed(page);
  await rested(page);
  await page.evaluate(() => scrollTo({ top: 0, behavior: 'instant' }));
  expect(await rested(page)).toBe(0);
  await page.reload();
  await expect(page.locator('.xp-card[data-on]')).toHaveCount(1);
  expect(await rested(page)).toBe(0);
});

test("an address that isn't the explorer's opens no episode", async ({
  page
}) => {
  const href = await cards(page)
    .nth(3)
    .locator('.xp-title a')
    .getAttribute('href');
  await page.goto('about:blank');
  await page.goto(`/#open=${href!.slice(1)}&unknown=1`);
  await expect(page.locator('[data-explorer][data-live]')).toBeAttached();
  await expect(cards(page)).toHaveCount(episodes.length);
  await expect(page.locator('.xp-card[data-on]')).toHaveCount(0);
});

test('Up and Down scroll words too long for the close-up, from in them', async ({
  page,
  browserName
}) => {
  await page.setViewportSize({ width: 1100, height: 700 });
  const card = cards(page).nth(2);
  await card.locator('.xp-desc').evaluate((desc) => {
    desc.textContent = 'A long story about fixtures and feeds. '.repeat(60);
  });
  await card.locator('.xp-art').click();
  await landed(page);
  const words = card.getByRole('group', { name: 'About this episode' });
  await expect(words).toHaveAttribute('tabindex', '0');
  const scrolls = async () => {
    await page.keyboard.press('ArrowDown');
    // (Playwright's WebKit scrolls nothing with an arrow key, on any page.)
    if (browserName !== 'webkit') {
      await expect
        .poll(() => words.evaluate((el) => el.scrollTop))
        .toBeGreaterThan(0);
    }
    await expect(card).toHaveAttribute('data-on', '');
  };
  await words.focus();
  await scrolls();
  // From a face among them too.
  await words.evaluate((el) => el.scrollTo(0, 0));
  await words
    .getByRole('link')
    .first()
    .evaluate((el) => el.focus({ preventScroll: true }));
  await scrolls();
  // The others still step, and words with room for them are no stop.
  await page.keyboard.press('ArrowRight');
  const next = page.locator('.xp-card[data-on]');
  await expect(next).toHaveAttribute('data-index', '3');
  await landed(page);
  await page.setViewportSize({ width: 1440, height: 1000 });
  await expect(next.locator('.xp-read')).not.toHaveAttribute('tabindex');
  await expect(card.locator('.xp-read')).not.toHaveAttribute('tabindex');
  await page.keyboard.press('ArrowDown');
  await expect(next).toHaveAttribute('data-index', '4');
});

test('a press on a control of the close-up counts though the page moves under it', async ({
  page
}) => {
  const on = page.locator('.xp-card[data-on]');
  const press = async (name: RegExp, slide = 0) => {
    await landed(page);
    await rested(page);
    const box = (await page.getByRole('button', { name }).boundingBox())!;
    const x = box.x + box.width / 2;
    const y = box.y + box.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await on.locator('.xp-detail').evaluate((el) => {
      (el as HTMLElement).style.translate = '0 -90px';
    });
    await page.mouse.move(x + slide, y);
    await page.mouse.up();
  };
  await openPartway(page);
  // Slid off it, the press is taken back, as anywhere.
  await press(/^Close episode/, 60);
  await expect(on).toHaveCount(1);
  await on.locator('.xp-detail').evaluate((el) => {
    (el as HTMLElement).style.translate = '';
  });
  await press(/^Close episode/);
  await expect(on).toHaveCount(0);
});

for (const [where, slide] of [
  ['on it', 0],
  ['beside it', 90]
] as const) {
  test(`a press on Up next let go ${where} queues nothing once an arrow key has stepped on`, async ({
    page
  }) => {
    const on = page.locator('.xp-card[data-on]');
    const queue = on.locator('.xp-queue');
    await cards(page).nth(1).locator('.xp-art').click();
    await landed(page);
    const first = await on.getAttribute('data-id');
    await queue.hover();
    await page.mouse.down();
    await page.keyboard.press('ArrowRight');
    await expect(on).not.toHaveAttribute('data-id', first!);
    await landed(page);
    await on.locator('.xp-detail').evaluate((el, by) => {
      (el as HTMLElement).style.translate = `0 -${by}px`;
    }, slide);
    await page.mouse.up();
    await expect(queue).toHaveAttribute('aria-pressed', 'false');
    expect(
      await page.evaluate(() => localStorage.getItem('starpod:queue') ?? '')
    ).not.toContain('"id"');
  });
}

test('an episode opened from a filtered link closes to where the page was, its focus ring with it', async ({
  page
}) => {
  await page.goto('about:blank');
  await page.goto('/#kind=video');
  await showsResults(page);
  const from = await rested(page);
  const art = cards(page).nth(1).locator('.xp-art');
  await art.evaluate((el: HTMLElement) => el.focus({ preventScroll: true }));
  await page.keyboard.press('Enter');
  await landed(page);
  // The ring as the card sets off home, its wait stepped through there and then.
  await art.evaluate((el) =>
    new MutationObserver((_, observer) => {
      observer.disconnect();
      const ring = () => getComputedStyle(el).outlineColor;
      const wait = el
        .getAnimations()
        .find(
          (animation) =>
            (animation as CSSAnimation).animationName === 'xp-ring-waits'
        );
      const seen: Array<string> = [];
      if (wait) {
        wait.pause();
        const { endTime } = wait.effect!.getComputedTiming();
        for (const share of [0, 0.5, 0.99]) {
          wait.currentTime = Number(endTime) * share;
          seen.push(ring());
        }
        wait.finish();
        seen.push(ring());
      }
      Object.assign(window, { seen });
    }).observe(el.closest('.xp-card')!, { attributeFilter: ['data-on'] })
  );
  await page.keyboard.press('Escape');
  await expect(art).toBeFocused();
  // Out of sight while the card turns over, and there once it has landed.
  const hidden = expect.stringMatching(/, 0\)$|\/ 0\)$|transparent/);
  expect(
    await page.evaluate(() => (window as unknown as { seen: unknown }).seen)
  ).toEqual([
    hidden,
    hidden,
    hidden,
    expect.stringMatching(/^oklch\([^/]+\)$/)
  ]);
  near(await rested(page), from);
});

test('Escape and × take the close-up back out of history', async ({ page }) => {
  const on = page.locator('.xp-card[data-on]');
  const { from, index } = await openPartway(page);
  const entries = await page.evaluate(() => history.length);
  await page.keyboard.press('Escape');
  await expect(on).toHaveCount(0);
  await expect(page).toHaveURL(/\/$/);
  near(await rested(page), from);
  const art = page.locator(`.xp-card[data-index="${index}"] .xp-art`);
  await expect(art).toBeFocused();

  await page.keyboard.press('Enter');
  await expect(on).toHaveAttribute('data-index', index);
  await page.getByRole('button', { name: /^Close episode/ }).click();
  await expect(on).toHaveCount(0);
  await expect(page).toHaveURL(/\/$/);
  expect(await page.evaluate(() => history.length)).toBe(entries);

  // Filtered while it is open, closing it leaves that cut.
  await page.keyboard.press('Enter');
  await expect(on).toHaveCount(1);
  const person = await page
    .locator('#xp-people input:not([value=""])')
    .first()
    .getAttribute('value');
  await pick(page, 'xp-people', person!);
  await expect(page).toHaveURL(/#guest=.+&open=/);
  await page.locator('.xp-card[data-on] .xp-art').focus();
  await page.keyboard.press('Escape');
  await expect(on).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`#guest=${person}$`));
});

test('a link or a reload opens the close-up it names', async ({ page }) => {
  const { slug } = (
    await page.locator('.xp-card').evaluateAll((items) =>
      items.map((li) => ({
        slug: li.querySelector('.xp-title a')!.getAttribute('href')!.slice(1)
      }))
    )
  )[12]!;
  await page.goto('about:blank');
  await page.goto(`/#open=${slug}`);
  const on = page.locator('.xp-card[data-on]');
  for (const again of [true, false]) {
    await expect(page.locator('[data-explorer][data-live]')).toBeAttached();
    await expect(on.locator('.xp-title a')).toHaveAttribute('href', `/${slug}`);
    await expect(on.locator('.xp-art')).toBeInViewport({ ratio: 0.9 });
    if (again) {
      await rested(page);
      await page.reload();
    }
  }
  await page.keyboard.press('Escape');
  await expect(on).toHaveCount(0);
  await expect(page).toHaveURL(/\/#all$/);
});

test('leans the strip cells in view, and the ones it scrolls to', async ({
  page
}) => {
  await cards(page).nth(2).locator('.xp-art').click();
  await expect(page.locator('[data-explorer]')).toHaveAttribute(
    'data-open',
    ''
  );
  // In view every cell is in depth and leans; two screens off, none is.
  const depth = () =>
    page.evaluate(() => {
      const cells = [
        ...document.querySelectorAll<HTMLElement>(
          '.xp-list > .xp-card:not([hidden], [data-on])'
        )
      ].map((li) => ({ li, box: li.getBoundingClientRect() }));
      const seen = cells.filter(
        ({ box }) => box.bottom > 0 && box.top < innerHeight
      );
      return {
        seen: seen.length,
        flat: seen.filter(({ li }) => li.dataset.depth === undefined).length,
        upright: seen.filter(
          ({ li }) =>
            getComputedStyle(li.querySelector('.xp-turn')!).rotate === 'none'
        ).length,
        far: cells.filter(
          ({ li, box }) =>
            li.dataset.depth !== undefined &&
            (box.top > innerHeight * 3 || box.bottom < -innerHeight * 2)
        ).length
      };
    });
  // (Polled together: opened from the top of the page, the page scrolls up
  // to the archive as the cards fly.)
  await expect
    .poll(async () => {
      const { seen, ...rest } = await depth();
      return { many: seen > 2, ...rest };
    })
    .toMatchObject({ many: true, flat: 0, upright: 0, far: 0 });
  // A screen down the strip and back: cells take depth as they come.
  const screen = await page.evaluate(() => innerHeight);
  for (const by of [screen, -screen]) {
    await page.mouse.wheel(0, by);
    await expect.poll(depth).toMatchObject({ flat: 0, upright: 0, far: 0 });
  }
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

test('leaves keys to the widgets that take them', async ({ page }) => {
  const first = (await shown(page))[1]!;
  await cards(page).filter({ hasText: first.title }).locator('.xp-art').click();
  const on = page.locator('.xp-card[data-on]');
  await expect(on).toHaveAttribute('data-index', String(first.index));
  // A key pressed in another part of the page belongs to it.
  await page.locator('a[href="/about"]').first().focus();
  await page.keyboard.press('ArrowRight');
  // A key another widget handled is not ours either.
  await page.evaluate(() =>
    document.addEventListener('keydown', (event) => event.preventDefault(), {
      once: true
    })
  );
  await on.locator('.xp-art').focus();
  await page.keyboard.press('ArrowRight');
  // Escape in the search field is the field's.
  await page.getByRole('searchbox', { name: 'Filter episodes' }).focus();
  await page.keyboard.press('Escape');
  await expect(on).toHaveAttribute('data-index', String(first.index));
  await expect(on).toHaveCount(1);
  // From the card itself the keys still step and close.
  await on.locator('.xp-art').focus();
  await page.keyboard.press('ArrowRight');
  await expect(on).not.toHaveAttribute('data-index', String(first.index));
  await page.keyboard.press('Escape');
  await expect(on).toHaveCount(0);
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

test('comes back to the card it left, closing or returning', async ({
  page
}) => {
  // Two navigations, each up to 15s in CI's Firefox.
  test.slow();
  const inView = (index: string, part = '.xp-art-box') =>
    page.evaluate(
      ([index, part]) => {
        const box = document
          .querySelector(`.xp-card[data-index="${index}"] ${part}`)!
          .getBoundingClientRect();
        const bar = document
          .querySelector('[data-xp-bar]')!
          .getBoundingClientRect();
        return (
          box.height > 0 &&
          box.top >= bar.bottom - 2 &&
          box.bottom <= innerHeight + 2
        );
      },
      [index, part] as const
    );
  await scrollPartway(page, 0.4);
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
  // The whole card nearest the middle of the view, once the window has
  // followed there. Cards run tall, so pick by distance rather than a band.
  const middle = () =>
    page.evaluate(() => {
      const bar = document
        .querySelector('[data-xp-bar]')!
        .getBoundingClientRect().bottom;
      const whole = [
        ...document.querySelectorAll<HTMLElement>('.xp-list > .xp-card')
      ].filter((li) => {
        const box = li.getBoundingClientRect();
        return box.top >= bar && box.bottom <= innerHeight;
      });
      const off = (li: HTMLElement) => {
        const box = li.getBoundingClientRect();
        return Math.abs((box.top + box.bottom) / 2 - innerHeight / 2);
      };
      return whole.sort((a, b) => off(a) - off(b))[0]?.dataset.index;
    });
  await expect.poll(middle).toBeTruthy();
  const index = (await middle())!;
  const card = page.locator(`.xp-card[data-index="${index}"]`);
  // Stepping on from it and closing comes back to the card in the close-up.
  await card.locator('.xp-art').click();
  await page.keyboard.press('ArrowRight');
  const on = page.locator('.xp-card[data-on]');
  await expect(on).not.toHaveAttribute('data-index', index);
  const stepped = (await on.getAttribute('data-index'))!;
  await page.keyboard.press('Escape');
  await expect(on).toHaveCount(0);
  await expect.poll(() => inView(stepped)).toBe(true);
  // Opening its episode from the close-up and coming back does too.
  await page.locator(`.xp-card[data-index="${stepped}"] .xp-art`).click();
  await landed(page);
  await page.locator('.xp-card[data-on] .xp-open').click();
  await expect(page.locator('[data-explorer]')).toHaveCount(0, {
    timeout: 15_000
  });
  await page.goBack();
  await expect(page.locator('[data-explorer][data-live]')).toBeAttached({
    timeout: 15_000
  });
  // (Back in the close-up, on the same episode.)
  await expect(on).toHaveAttribute('data-index', stepped);
  await expect.poll(() => inView(stepped, '.xp-art')).toBe(true);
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
      .locator(`.xp-card[data-index="${index}"] .xp-title a`)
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

test('adds the open episode to Up next', async ({ page }) => {
  await cards(page).nth(1).locator('.xp-art').click();
  const queue = page.locator('.xp-card[data-on] .xp-queue');
  await landed(page);
  await queue.click();
  await expect(queue).toHaveAttribute('aria-pressed', 'true');
  await expect(queue).toContainText('In Up next');
  const id = await page.locator('.xp-card[data-on]').getAttribute('data-id');
  expect(
    await page.evaluate(() => localStorage.getItem('starpod:queue'))
  ).toContain(id!);
  await queue.click();
  await expect(queue).toHaveAttribute('aria-pressed', 'false');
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

test('a pause just past the start of an episode keeps its close-up open in the In progress cut', async ({
  page
}) => {
  const id = (await cards(page).nth(1).getAttribute('data-id'))!;
  await page.evaluate(
    (id) => localStorage.setItem(`starpod:pos:${id}`, '40'),
    id
  );
  await page.reload();
  await page.locator('[data-xp-progress]').click();
  await expect(cards(page)).toHaveCount(1);
  const card = page.locator(`.xp-card[data-id="${id}"]`);
  await card.getByRole('button', { name: /^Play episode/ }).click();
  const media = page.locator('.starpod-media');
  await expect
    .poll(() => media.evaluate((video: HTMLVideoElement) => video.currentTime))
    .toBeGreaterThan(40);
  await card.locator('.xp-art').click();
  await expect(card).toHaveAttribute('data-on', '');
  await expect(page).toHaveURL(/&open=/);

  // Back to 28 seconds, which is saved as the seek lands and is not in
  // progress, then K at 31, before the place is saved again.
  const saves = await media.evaluate(
    (video: HTMLVideoElement, key) =>
      new Promise<Array<string | null>>((resolve) => {
        const saves: Array<string | null> = [];
        const save = () => saves.push(localStorage.getItem(key));
        const tick = () => {
          if (video.currentTime < 31 || video.currentTime > 40) {
            return;
          }
          video.removeEventListener('timeupdate', tick);
          save();
          video.addEventListener('pause', () => {
            save();
            // (Whatever follows the pause has been drawn.)
            requestAnimationFrame(() => setTimeout(() => resolve(saves)));
          });
          document.body.dispatchEvent(
            new KeyboardEvent('keydown', { bubbles: true, key: 'k' })
          );
        };
        video.addEventListener('timeupdate', tick);
        video.currentTime = 28;
      }),
    `starpod:pos:${id}`
  );
  expect(saves[0]).toBe('28');
  expect(Number(saves[1])).toBeGreaterThan(30);
  await expect(cards(page)).toHaveCount(1);
  await expect(card).toHaveAttribute('data-on', '');
  await expect(page.locator('[data-explorer]')).toHaveAttribute('data-open', '');
  await expect(page).toHaveURL(/&open=/);
});
