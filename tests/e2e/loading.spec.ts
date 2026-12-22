import { type Locator, type Page } from '@playwright/test';

import { episodes } from '../fixture-site/feed/episodes';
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

/** The pages the browser was asked to prefetch or prerender. */
const speculated = (page: Page) =>
  page.evaluate(() =>
    [
      ...document.querySelectorAll<HTMLScriptElement>(
        'script[type="speculationrules"]'
      )
    ].flatMap((script) => {
      const rules = JSON.parse(script.textContent || '{}');
      return [...(rules.prefetch ?? []), ...(rules.prerender ?? [])].flatMap(
        (rule: { urls?: Array<string> }) => rule.urls ?? []
      );
    })
  );

test.describe('what a page loads on landing', () => {
  test.use({ viewport: { width: 1350, height: 940 } });

  test("the home page's hero art comes at the size it is shown, its backdrop smaller", async ({
    page
  }) => {
    await page.goto('/');
    const art = page.locator('.xp-hero-art');
    await expect(art).toHaveAttribute('srcset', /320w.*640w.*960w/);
    expect(await shownWidth(art)).toBe(320);
    expect(await backdropWidth(page.locator('.xp-hero-ambient'))).toBe(160);
  });

  test("an episode's stage art comes at the size it is shown, its light and backdrop smaller", async ({
    page
  }) => {
    await page.goto(episodes[0].path);
    const art = page.locator('.stage-art');
    await expect(art).toHaveAttribute('srcset', /320w.*640w.*960w/);
    expect(await shownWidth(art)).toBe(320);
    expect(await backdropWidth(page.locator('.stage-light'))).toBe(160);
    expect(
      await backdropWidth(
        page.locator('.stage-frame > [aria-hidden="true"]').first()
      )
    ).toBe(160);
  });

  test("the show's art waits its turn, at its slot's size; both faces are preloaded", async ({
    page
  }) => {
    await page.goto('/');
    await expect(page.locator('link[rel="preload"][as="image"]')).toHaveCount(
      0
    );
    await expect(page.locator('link[rel="preload"][as="font"]')).toHaveCount(2);
    const art = page.locator('.rail .show-art img');
    await expect(art).not.toHaveAttribute('fetchpriority', 'high');
    expect(await shownWidth(art)).toBe(160);
  });

  test('a link is prefetched once hovered, not for being in view', async ({
    page
  }) => {
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    expect(await speculated(page)).toEqual([]);

    const link = page.locator('.xp-hero a[href^="/"]').first();
    const href = await link.getAttribute('href');
    await link.hover();
    await expect
      .poll(() => speculated(page))
      .toContainEqual(expect.stringContaining(href!));
  });
});
