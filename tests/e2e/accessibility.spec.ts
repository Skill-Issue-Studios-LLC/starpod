/**
 * What a screen reader, a keyboard and an agent get from a Starpod site.
 *
 * Every page type is scanned with axe in both color schemes at both sizes,
 * then the palette and a playing episode, and the controls whose names or
 * keys a checker can't judge are driven by hand.
 */
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';

import { featured, guests } from '../fixture-site/feed/episodes';
import { expect, rendered, test } from './fixture';

const { hero, markdownAndFeed } = featured;

/** Every page a generated show site has. */
const PAGES = [
  ['home', '/'],
  ['episode', markdownAndFeed.path],
  ['about', '/about'],
  ['people', '/people'],
  ['person', `/people/${guests.casey.id}`],
  ['collections', '/collections'],
  ['collection', '/collections/start-here'],
  ['contact', '/contact'],
  ['not found', '/nothing-here']
] as const;

const DESKTOP = { width: 1440, height: 900 };
const PHONE = { width: 390, height: 844 };

/**
 * The one rule this suite leaves out:
 * `region` - the rail's resize separator must be the first box the layout
 * lays out, so it anchors the rail, which puts it outside every landmark
 * (Layout.astro).
 */
const SKIPPED = ['region'];

const TAGS = [
  'wcag2a',
  'wcag2aa',
  'wcag21a',
  'wcag21aa',
  'wcag22aa',
  'best-practice'
];

/**
 * Once nothing on the page is still moving, so axe reads settled color. The
 * page's own endless ones (a scroll timeline, the equalizer) never finish,
 * so this waits a moment at most.
 */
const settled = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((done) => {
        setTimeout(done, 1500);
        void Promise.all(
          document
            .getAnimations()
            .filter((animation) => animation.playState === 'running')
            .map((animation) => animation.finished.catch(() => undefined))
        ).then(() => done());
      })
  );

/** Everything axe finds on the page as it stands. */
async function scan(page: Page) {
  await settled(page);
  return new AxeBuilder({ page }).withTags(TAGS).disableRules(SKIPPED).analyze();
}

/**
 * One line per finding, so a failure says what and where. A contrast finding
 * is asked again with the element in view: axe reads the color behind a box
 * from what is painted over it, and guesses when the box is off screen.
 */
async function report(
  page: Page,
  violations: Awaited<ReturnType<typeof scan>>['violations']
) {
  const lines: Array<string> = [];
  for (const violation of violations) {
    for (const node of violation.nodes) {
      const where = node.target.join(' ');
      if (
        violation.id === 'color-contrast' &&
        ((await comingUp(page, where)) || !(await stands(page, where)))
      ) {
        continue;
      }
      lines.push(
        `${violation.id} [${violation.impact}] ${where} - ${
          node.failureSummary?.split('\n').pop()?.trim() ?? violation.help
        }`
      );
    }
  }
  return lines;
}

/**
 * Is this a live script line other than the current one? Those are faded on
 * purpose, to show what is coming, and the same words are in the transcript
 * further down the page, whose contrast is checked.
 */
const comingUp = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((el) => !!el.closest(".script-line:not([data-d='0'])"));

/** Does this one element still fail on contrast once it is on screen? */
async function stands(page: Page, selector: string) {
  await page
    .locator(selector)
    .first()
    .scrollIntoViewIfNeeded({ timeout: 2000 })
    .catch(() => undefined);
  await settled(page);
  const again = await new AxeBuilder({ page })
    .include(selector)
    .withRules(['color-contrast'])
    .analyze();
  return again.violations.length > 0;
}

/**
 * A page ready to scan. A clamped preview (the notes, the transcript) clips
 * what it hides, and the clipped text still lays out over the sections below
 * it, which is where axe reads its color from. So each one is opened; its
 * button shows once the page has measured the preview, which it does near
 * the screen.
 */
async function open(page: Page, path: string) {
  await page.goto(path);
  await expect(page.locator('main')).toBeVisible();
  for (const box of await page.locator('.ep-clamp-box').all()) {
    await box.scrollIntoViewIfNeeded();
    await rendered(page);
    const more = box.locator('[data-ep-expand]:visible');
    if (await more.count()) {
      await more.click();
    }
  }
  await page.evaluate(() => scrollTo(0, 0));
  // The explorer parks most of the archive once the grid has a size, and
  // the list is only whole once it has.
  if (await page.locator('[data-explorer]').count()) {
    await expect(page.locator('.xp-park').first()).toBeAttached();
  }
}

for (const scheme of ['light', 'dark'] as const) {
  for (const [size, viewport] of [
    ['desktop', DESKTOP],
    ['phone', PHONE]
  ] as const) {
    test.describe(`${scheme} ${size}`, () => {
      // Reduced motion, so nothing is mid-flight; the palette and the
      // playing episode below are scanned with motion as it ships. A phone
      // has a finger, which the transcript's tap targets answer to.
      test.use({
        colorScheme: scheme,
        contextOptions: { reducedMotion: 'reduce' },
        hasTouch: size === 'phone',
        viewport
      });

      test('every page passes axe', async ({ page }) => {
        test.slow();
        const findings: Array<string> = [];
        for (const [name, path] of PAGES) {
          await open(page, path);
          const { violations } = await scan(page);
          findings.push(
            ...(await report(page, violations)).map((line) => `${name}: ${line}`)
          );
        }
        expect(findings).toEqual([]);
      });
    });
  }
}

test.describe('the search palette', () => {
  test('passes axe with results showing', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Search episodes' }).first().click();
    const field = page.getByRole('combobox', { name: 'Search episodes' });
    await expect(field).toBeFocused();
    await field.fill('fixtures');
    await expect(page.getByRole('option').first()).toBeVisible();
    const { violations } = await scan(page);
    expect(await report(page, violations)).toEqual([]);
  });
});

test.describe('a playing episode', () => {
  test('passes axe with the dock and the live transcript up', async ({
    page
  }) => {
    // Video: it plays in all three browsers, where CI's Firefox has no sound
    // output and an MP3 there fails instead (player.spec.ts).
    await open(page, hero.path);
    await page
      .locator('.stage')
      .getByRole('button', { name: 'Play episode', exact: true })
      .first()
      .click();
    await expect(page.locator('html')).toHaveAttribute('data-playing', 'true');
    await expect(page.getByRole('region', { name: 'Player' })).toBeVisible();
    const { violations } = await scan(page);
    expect(await report(page, violations)).toEqual([]);
    await expect(page.locator('html')).toHaveAttribute('data-playing', 'true');
  });
});

test.describe('the now-playing card', () => {
  /** Plays the video episode, and opens the card from the dock's title. */
  async function openCard(page: Page) {
    await page.goto(hero.path);
    await page
      .locator('.stage')
      .getByRole('button', { name: 'Play episode', exact: true })
      .first()
      .click();
    await expect(page.locator('html')).toHaveAttribute('data-playing', 'true');
    await page.locator('.island-name').click();
    const card = page.getByRole('dialog', { name: /^Now playing/ });
    await expect(card).toBeVisible();
    await expect(card).not.toHaveAttribute('data-moving');
    return card;
  }

  for (const scheme of ['light', 'dark'] as const) {
    test(`passes axe, ${scheme}`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      const card = await openCard(page);
      // Covers included: they carry an episode's number, so it is in their name.
      await expect(card.getByRole('button', { name: /^Ep 69\b/ })).toBeVisible();
      const { violations } = await scan(page);
      expect(await report(page, violations)).toEqual([]);
    });
  }

  // 1280 by 1024 at 400% zoom: wider than it is tall, as a phone on its side
  // is, with none of its width.
  test('fits its width at 400% zoom', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 256 });
    const card = await openCard(page);
    const cutOff = await card.evaluate((el) =>
      [...el.querySelectorAll<HTMLElement>('.island-name, .scrubber, button')]
        .filter((part) => part.checkVisibility({ visibilityProperty: true }))
        .filter((part) => !part.closest('.island-queue'))
        .filter((part) => {
          const box = part.getBoundingClientRect();
          return box.left < 0 || box.right > innerWidth;
        })
        .map((part) => part.getAttribute('aria-label') ?? part.textContent)
    );
    expect(cutOff).toEqual([]);
  });
});

test.describe('names say what is on screen', () => {
  test('a live transcript line is named by the words it holds', async ({
    page
  }) => {
    await page.goto(markdownAndFeed.path);
    const line = page.getByRole('list', { name: 'Live transcript' }).getByRole('button').first();
    const words = (await line.locator('.script-text').textContent())!.trim();
    expect(words).not.toBe('');
    await expect(line).toHaveAccessibleName(new RegExp(asPattern(words)));
    await expect(line).toHaveAccessibleName(/^Play from /);
  });

  test('a timestamp chip is named by the time it shows', async ({ page }) => {
    await page.goto(markdownAndFeed.path);
    const chip = page.locator('.transcript .seek-chip').first();
    const shown = (await chip.textContent())!.trim();
    expect(shown).toMatch(/^\d\d:\d\d:\d\d$/);
    await expect(chip).toHaveAccessibleName(`Play from ${shown}`);
  });

  test('the search trigger is named by its own words', async ({ page }) => {
    await page.goto('/');
    const trigger = page.locator('.search-trigger');
    await expect(trigger).toHaveAccessibleName('Search episodes');
  });
});

test.describe('the keyboard', () => {
  test('the palette hands its arrow keys the results, not Tab', async ({
    page,
    browserName
  }) => {
    await page.goto('/');
    const trigger = page.getByRole('button', { name: 'Search episodes' }).first();
    // Opened from the keyboard, which is what has to get its focus back.
    await trigger.focus();
    await page.keyboard.press('Enter');
    const field = page.getByRole('combobox', { name: 'Search episodes' });
    await field.fill('fixtures');
    await expect(page.getByRole('option').first()).toBeVisible();

    // Tab does not walk into the list.
    // WebKit reaches links with Option-Tab, as Safari does by default.
    await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
    await expect(page.locator('[role="option"]:focus')).toHaveCount(0);

    await field.focus();
    await page.keyboard.press('ArrowDown');
    const chosen = page.getByRole('option', { selected: true });
    await expect(chosen).toHaveCount(1);
    await expect(field).toHaveAttribute(
      'aria-activedescendant',
      (await chosen.getAttribute('id'))!
    );

    await page.keyboard.press('Escape');
    await expect(trigger).toBeFocused();
  });

  test('Ctrl or Command with Enter opens a result in a new tab', async ({
    page
  }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'Search episodes' }).first().click();
    const field = page.getByRole('combobox', { name: 'Search episodes' });
    await field.fill('fixtures');
    const chosen = page.getByRole('option', { selected: true });
    await expect(chosen).toHaveCount(1);
    const href = (await chosen.getAttribute('href'))!;
    const opened = page.context().waitForEvent('page');
    await page.keyboard.press('ControlOrMeta+Enter');
    await expect(await opened).toHaveURL(href);
    // The palette stays, on the same result, for the next one.
    await expect(page).toHaveURL('/');
    await expect(field).toBeVisible();
  });

  test('a focused card is never under the toolbar at 400% zoom', async ({
    page,
    browserName
  }) => {
    const tab = browserName === 'webkit' ? 'Alt+Tab' : 'Tab';
    await page.setViewportSize({ width: 320, height: 256 });
    await page.goto('/');
    await expect(page.locator('.xp-park').first()).toBeAttached();
    await page.getByRole('button', { name: /^Sort/ }).focus();
    const covered: Array<string> = [];
    for (let stops = 0; stops < 24; stops++) {
      await page.keyboard.press(tab);
      await rendered(page);
      const found = await page.evaluate(() => {
        const el = document.activeElement!;
        const box = el.getBoundingClientRect();
        const seen = [0.1, 0.5, 0.9].some((y) =>
          [0.1, 0.5, 0.9].some((x) =>
            el.contains(
              document.elementFromPoint(
                box.x + box.width * x,
                box.y + box.height * y
              )
            )
          )
        );
        return seen ? null : (el.getAttribute('aria-label') ?? el.textContent);
      });
      if (found !== null) {
        covered.push(found);
      }
    }
    await expect(page.locator('.xp-card :focus')).toHaveCount(1);
    expect(covered).toEqual([]);
  });

  test('a filter menu opens, chooses and gives focus back', async ({
    page
  }) => {
    await page.goto('/');
    const year = page.getByRole('button', { name: /^Year/ });
    await year.scrollIntoViewIfNeeded();
    await year.focus();
    await page.keyboard.press('Enter');
    const menu = page.locator('#xp-year');
    await expect(menu).toBeVisible();
    await expect(menu.getByRole('radio', { name: /Any year/ })).toBeChecked();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(year).toBeFocused();
  });

  test('tabbing on into a folded transcript keeps the focus on screen', async ({
    page,
    browserName
  }) => {
    // 1280 by 1024 at 400% zoom: what is under the transcript is on screen
    // with its fold, and the browser would hold on to that as it opens.
    await page.setViewportSize({ width: 320, height: 256 });
    await page.goto(hero.path);
    const folded = page.locator('.transcript[data-clamped]');
    await page.locator('.transcript .seek-chip').first().focus();
    await expect(folded).toHaveCount(1);
    for (let stops = 0; (await folded.count()) && stops < 20; stops++) {
      await page.keyboard.press(browserName === 'webkit' ? 'Alt+Tab' : 'Tab');
      await rendered(page);
      await expect(page.locator(':focus')).toBeInViewport();
    }
    await expect(folded).toHaveCount(0);
  });

  test('player keys stay out of what is being typed', async ({ page }) => {
    // With an episode loaded: without one the keys do nothing anywhere.
    await page.goto(hero.path);
    await page
      .locator('.stage')
      .getByRole('button', { name: 'Play episode', exact: true })
      .first()
      .click();
    await expect(page.locator('html')).toHaveAttribute('data-playing', 'true');
    await page.getByRole('link', { name: 'Contact' }).first().click();
    await expect(page).toHaveURL(/\/contact$/);
    await expect(page.getByRole('region', { name: 'Player' })).toBeVisible();
    const message = page.getByRole('textbox', { name: /message/i });
    await message.fill('');
    await message.pressSequentially('kjlmwf');
    await expect(message).toHaveValue('kjlmwf');
  });
});

for (const scheme of ['light', 'dark'] as const) {
  test.describe(`a site with its own surface, ${scheme}`, () => {
    test.use({
      colorScheme: scheme,
      contextOptions: { reducedMotion: 'reduce' }
    });

    test('a host poster stays near the surface, whatever the photo', async ({
      page
    }) => {
      await page.goto('/about');
      for (const surface of [0.2, 0.55, 0.98]) {
        for (const photo of [0.05, 0.95]) {
          await page.addStyleTag({
            content: `:root { --surface: oklch(${surface} 0.01 250) !important; }
              .ab-host { --live-img: oklch(${photo} 0.1 30) !important; }`
          });
          await expect
            .poll(() =>
              page
                .locator('.ab-host')
                .first()
                .evaluate((el) =>
                  Number(
                    getComputedStyle(el)
                      .getPropertyValue('--ab-ground')
                      .match(/okl(?:ch|ab)\(([\d.]+)/)?.[1]
                  )
                )
            )
            .toBeCloseTo(0.8 * surface + 0.1, 2);
        }
      }
    });
  });
}

/** The words of a transcript line, as a regular expression. */
function asPattern(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
