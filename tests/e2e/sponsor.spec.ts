import { type Locator } from '@playwright/test';

import { featured, sponsor } from '../fixture-site/feed/episodes';
import { expect, test } from './fixture';

// The show's own sponsor, from the fixture config's `sponsor`: placed in the
// sidebar and as a band at the end of each page.

const role = 'Fixture sponsor';

const drawn = (image: Locator) =>
  expect.poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);

test('the sponsor is in the sidebar of every page, as a paid link', async ({ page }) => {
  for (const path of ['/', '/about', `/${featured.sections.slug}`]) {
    await page.goto(path);
    const link = page.locator('.rail').getByRole('link', { name: `${sponsor.name}, ${role}` });
    await expect(link).toBeVisible();
    await expect(link).toHaveAttribute('href', sponsor.url);
    await drawn(link.locator('.show-sponsor-object'));
    await expect(link).toHaveAttribute('rel', /\bsponsored\b/);
  }
});

test('the band ends a page, and the home page leaves it to the sidebar', async ({ page }) => {
  await page.goto('/about');
  const band = page.getByRole('region', { name: role });
  await expect(band.getByRole('heading', { name: sponsor.name })).toBeVisible();
  await expect(band.getByRole('link', { name: 'See the fixtures' })).toHaveAttribute(
    'rel',
    /\bsponsored\b/
  );
  await expect(band.getByRole('link', { name: 'Meet the show' })).toHaveAttribute('href', '/about');
  await band.scrollIntoViewIfNeeded();
  await drawn(band.locator('img'));
  await expect(page.locator('main > section').last()).toHaveAttribute('aria-label', role);

  await page.goto('/');
  await expect(page.getByRole('region', { name: role })).toHaveCount(0);
});

test('a collapsed sidebar keeps the logo and names the sponsor on hover', async ({ page }) => {
  await page.goto('/about');
  await page.locator('.rail-toggle').click();
  await expect(page.locator('html')).toHaveAttribute('data-rail', 'collapsed');
  const link = page.locator('.rail').getByRole('link', { name: `${sponsor.name}, ${role}` });
  await expect(link.locator('.show-sponsor-mark svg')).toBeVisible();
  await expect(link.locator('.show-sponsor-open')).toBeHidden();
  await expect.poll(async () => (await link.boundingBox())!.width).toBeLessThanOrEqual(48);
  await link.hover();
  await expect(page.locator('#rail-tip')).toHaveText(`${sponsor.name}, ${role}`);
});

test("the logo's ink stays dark on its white circle in either scheme", async ({ page }) => {
  await page.goto('/about');
  const logo = page.locator('.rail .show-sponsor .ep-logo').first();
  const ink = () => logo.evaluate((el) => getComputedStyle(el).color);
  await page.emulateMedia({ colorScheme: 'light' });
  const light = await ink();
  await page.emulateMedia({ colorScheme: 'dark' });
  expect(await ink()).toBe(light);
  expect(light).toBe(
    await logo.evaluate((el) => {
      const probe = el.appendChild(document.createElement('i'));
      probe.style.color = 'var(--on-media-ink)';
      return getComputedStyle(probe).color;
    })
  );
});

// The name's own line against the box that would clip it.
const spill = (name: Locator, box: string) =>
  name.evaluate((el, selector) => {
    el.textContent = 'Glassblowersguildhallworks';
    const range = document.createRange();
    range.selectNodeContents(el);
    return range.getBoundingClientRect().right - el.closest(selector)!.getBoundingClientRect().right;
  }, box);

test('a long word in the name wraps inside the sidebar', async ({ page }) => {
  await page.goto('/about');
  expect(await spill(page.locator('.rail .show-sponsor-name'), '.show-sponsor')).toBeLessThanOrEqual(0);
});

test('a short sidebar drops the hosts, not the sponsor, and still fits', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto('/about');
  const rail = page.locator('.rail');
  await expect(rail.locator('.show-sponsor')).toBeVisible();
  await expect(rail.locator('.rail-hosts')).toBeHidden();
  expect(await rail.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeLessThanOrEqual(0);

  await page.locator('.rail-toggle').click();
  await expect(rail.locator('.rail-hosts')).toBeVisible();
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('the sponsor is in the More sheet', async ({ page }) => {
    await page.goto('/about');
    await page.locator('.tabbar').getByRole('button', { name: 'More' }).click();
    await expect(
      page.locator('#more-sheet').getByRole('link', { name: `${sponsor.name}, ${role}` })
    ).toBeVisible();
  });

  test('a long word in the name wraps inside the band', async ({ page }) => {
    await page.goto('/about');
    expect(await spill(page.locator('.sponsor-band-name span'), '.sponsor-band-copy')).toBeLessThanOrEqual(0);
  });

  test('the home page has the band between the latest episode and the archive', async ({ page }) => {
    await page.goto('/');
    const band = page.getByRole('region', { name: role });
    await expect(band.getByRole('heading', { name: sponsor.name })).toBeVisible();
    await band.scrollIntoViewIfNeeded();
    await drawn(band.locator('img'));
    const top = async (locator: Locator) => (await locator.boundingBox())!.y;
    const bandTop = await top(band);
    expect(bandTop).toBeGreaterThan(await top(page.locator('main h2').first()));
    expect(bandTop).toBeLessThan(await top(page.locator('.xp-card').first()));
  });

  test("the band's text sits under its photo", async ({ page }) => {
    await page.goto('/about');
    const band = page.getByRole('region', { name: role });
    await band.scrollIntoViewIfNeeded();
    await drawn(band.locator('img'));
    const photo = (await band.locator('img').boundingBox())!;
    const name = (await band.getByRole('heading').boundingBox())!;
    expect(name.y).toBeGreaterThanOrEqual(photo.y + photo.height);
  });
});
