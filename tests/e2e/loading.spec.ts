import { type Locator, type Page } from '@playwright/test';

import { episodes, featured } from '../fixture-site/feed/episodes';
import { expect, test } from './fixture';

/** The width an image URL serves at. */
const servedWidth = (page: Page, src: string) =>
  page.evaluate(
    (src) =>
      new Promise<number>((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve(image.naturalWidth);
        image.onerror = reject;
        image.src = src;
      }),
    src
  );

/** The width of the rendition a loaded <img> picked from its srcset. */
async function shownWidth(image: Locator) {
  const current = () =>
    image.evaluate((img: HTMLImageElement) => img.currentSrc);
  await expect.poll(current).not.toBe('');
  return servedWidth(image.page(), await current());
}

/** The width of the image behind an element's `--art` background. */
async function backdropWidth(element: Locator) {
  const art = await element.evaluate((el) =>
    getComputedStyle(el).getPropertyValue('--art')
  );
  return servedWidth(element.page(), /url\("(.+)"\)/.exec(art)![1]);
}

/**
 * The pages the browser is asked to fetch ahead: through a prefetch link, or
 * a plain fetch (WebKit).
 */
function watchPrefetches(page: Page) {
  const fetched = new Set<string>();
  page.on('request', (request) => {
    const { origin, pathname } = new URL(request.url());
    if (
      origin === new URL(page.url()).origin &&
      ['fetch', 'other', 'document'].includes(request.resourceType()) &&
      request.frame() === page.mainFrame() &&
      request.isNavigationRequest() === false
    ) {
      fetched.add(pathname);
    }
  });
  return async () => [
    ...fetched,
    ...(await page.evaluate(() =>
      [
        ...document.querySelectorAll<HTMLLinkElement>('link[rel="prefetch"]')
      ].map((link) => new URL(link.href).pathname)
    ))
  ];
}

test.describe('what a page loads on landing', () => {
  test.use({ deviceScaleFactor: 1, viewport: { width: 1350, height: 940 } });

  test("the home page's hero art comes at the size it is shown, its backdrop smaller", async ({
    page
  }) => {
    await page.goto('/');
    const art = page.locator('.xp-hero-art');
    await expect(art).toHaveAttribute(
      'srcset',
      /320w.*480w.*640w.*960w.*1280w/
    );
    expect(await shownWidth(art)).toBe(480);
    expect(await backdropWidth(page.locator('.xp-hero-ambient'))).toBe(160);
  });

  test("an episode's stage art comes at the size it is shown, its light and backdrop smaller", async ({
    page
  }) => {
    await page.goto(episodes[0].path);
    const art = page.locator('.stage-art');
    await expect(art).toHaveAttribute(
      'srcset',
      /320w.*480w.*640w.*960w.*1280w/
    );
    expect(await shownWidth(art)).toBe(480);
    expect(await backdropWidth(page.locator('.stage-light'))).toBe(160);
    expect(
      await backdropWidth(
        page.locator('.stage-frame > [aria-hidden="true"]').first()
      )
    ).toBe(160);
  });

  test("the show's art waits its turn, at its slot's size; the title and text faces are preloaded", async ({
    page
  }) => {
    await page.goto('/');
    await expect(page.locator('link[rel="preload"][as="image"]')).toHaveCount(
      0
    );
    const preloads = page.locator('link[rel="preload"][as="font"]');
    await expect(preloads).toHaveCount(2);
    const preloaded = await preloads.evaluateAll((links) =>
      links.map((link) => {
        const { href } = link as HTMLLinkElement;
        const face = [...document.styleSheets]
          .flatMap((sheet) => [...sheet.cssRules])
          .find(
            (rule): rule is CSSFontFaceRule =>
              rule instanceof CSSFontFaceRule &&
              rule.style
                .getPropertyValue('src')
                .includes(new URL(href).pathname)
          );
        return {
          href,
          family: face?.style
            .getPropertyValue('font-family')
            .replace(/^"|"$/g, '')
            .replace(/-[0-9a-f]+$/, '')
        };
      })
    );
    expect(preloaded.map(({ family }) => family).sort()).toEqual([
      'Afacad',
      'Familjen Grotesk'
    ]);
    expect(new Set(preloaded.map(({ href }) => href)).size).toBe(2);
    const art = page.locator('.rail .show-art img');
    await expect(art).toHaveAttribute('loading', 'lazy');
    await expect(art).not.toHaveAttribute('fetchpriority', 'high');
    expect(await shownWidth(art)).toBe(160);
  });

  test('a link is prefetched once hovered, not for being in view', async ({
    page
  }) => {
    const link = page.locator('.xp-hero a[href^="/"]').first();
    await page.goto('/');
    const href = await link.getAttribute('href');
    const prefetched = watchPrefetches(page);
    await page.waitForLoadState('networkidle');
    expect(await prefetched()).not.toContainEqual(href);

    await link.hover();
    await expect.poll(prefetched).toContainEqual(href);
  });
});

/** Whether an <img>'s rendition covers the pixels it is drawn at. */
async function expectSharp(image: Locator, chosen: number, scale: number) {
  const drawn = await image.evaluate(
    (img) => img.getBoundingClientRect().width
  );
  expect(chosen).toBeGreaterThanOrEqual(
    Math.min(1280, Math.ceil(drawn * scale))
  );
}

for (const { width, deviceScaleFactor } of [
  { width: 1000, deviceScaleFactor: 1 },
  { width: 1350, deviceScaleFactor: 1 },
  { width: 1500, deviceScaleFactor: 1 },
  { width: 1728, deviceScaleFactor: 2 },
  { width: 1920, deviceScaleFactor: 1 },
  { width: 1440, deviceScaleFactor: 2 },
  { width: 2560, deviceScaleFactor: 2 }
]) {
  test.describe(`at ${width}px, ${deviceScaleFactor}x`, () => {
    test.use({ deviceScaleFactor, viewport: { width, height: 900 } });

    test('the hero and both episode stages pick the same art, sharp in each', async ({
      page
    }) => {
      await page.goto('/');
      const hero = page.locator('.xp-hero-art');
      const heroWidth = await shownWidth(hero);
      await expectSharp(hero, heroWidth, deviceScaleFactor);
      // The hero's episode has a timed transcript, so its stage is split; the
      // neighbor has none, so its stage takes the full width.
      for (const { path } of [featured.hero, featured.heroNeighbor]) {
        await page.goto(path);
        const stage = page.locator('.stage-art');
        expect(await shownWidth(stage)).toBe(heroWidth);
        await expectSharp(stage, heroWidth, deviceScaleFactor);
      }
    });
  });
}

test("the home page's archive answers before its images have loaded", async ({
  page
}) => {
  let release = () => {};
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(
    (url) => /\/_image|\.(webp|avif|png|jpe?g)$/.test(url.pathname),
    async (route) => {
      await held;
      await route.fallback();
    }
  );
  await page.goto('/', { waitUntil: 'commit' });
  await expect(page.locator('[data-explorer][data-live]')).toBeAttached();
  await page.locator('label:has(input[name=kind][value=video])').click();
  await expect(page).toHaveURL(/#kind=video$/);
  await expect(
    page.locator('.xp-card:not([hidden], [data-video])')
  ).toHaveCount(0);
  await page.locator('.xp-card:not([hidden]) .row-play').first().click();
  await expect(page.locator('.xp-card[data-current]')).toHaveCount(1);
  // All of it while the page was still loading.
  expect(await page.evaluate(() => document.readyState)).not.toBe('complete');
  release();
  await page.waitForLoadState('load');
  await expect(page).toHaveURL(/#kind=video$/);
  await expect(page.locator('.xp-card[data-current]')).toHaveCount(1);
});

test('a reload far down a sorted archive comes back to its place', async ({
  page,
  browserName
}) => {
  test.skip(browserName === 'firefox', 'Firefox loses the place either way');
  await page.goto('/#sort=oldest');
  await expect(page.locator('[data-explorer][data-live]')).toBeAttached();
  await page.waitForLoadState('load');
  await page.evaluate(() => scrollTo({ top: 2600, behavior: 'instant' }));
  const top = () => page.evaluate(() => scrollY);
  // The router has noted the place, which it does once scrolling ends.
  await expect
    .poll(() => page.evaluate(() => history.state?.scrollY ?? 0))
    .toBeGreaterThan(2000);
  const left = await top();
  if (browserName === 'chromium') {
    // Slow enough to restore the place before the archive is sorted.
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 8 });
  }
  await page.reload();
  await expect(page.locator('[data-explorer][data-live]')).toBeAttached();
  // WebKit restores it up to a card's height short, whenever the archive starts.
  await expect
    .poll(async () => Math.abs((await top()) - left))
    .toBeLessThan(250);
});
