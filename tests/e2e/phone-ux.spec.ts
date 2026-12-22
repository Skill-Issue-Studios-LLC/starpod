import { featured, guests } from '../fixture-site/feed/episodes';
import { expect, test } from './fixture';

const { sections } = featured;

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

test('a guest link from an episode opens on the results, not the hero', async ({
  page
}) => {
  await page.goto(sections.path);
  await page
    .locator('.stage .cast')
    .getByRole('link', { name: guests.casey.name })
    .click();
  await page.waitForURL(`**/#guest=${guests.casey.id}`);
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
    const links = page.locator('.ab-host-links a');
    await expect(links.first()).toBeVisible();
    for (const link of await links.all()) {
      await link.scrollIntoViewIfNeeded();
      // The pill stays 32px, and a tap 5px above or below it still lands on a
      // link: its own, or the next row's where the rows' tap areas meet.
      const reached = await link.evaluate((a: HTMLAnchorElement) => {
        const box = a.getBoundingClientRect();
        const x = box.left + box.width / 2;
        return [
          box.height,
          ...[box.top - 5, box.bottom + 5].map((y) =>
            a.parentElement!.parentElement!.contains(
              document.elementFromPoint(x, y)?.closest('a') ?? null
            )
          )
        ];
      });
      expect(reached).toEqual([32, true, true]);
    }
  });
});
