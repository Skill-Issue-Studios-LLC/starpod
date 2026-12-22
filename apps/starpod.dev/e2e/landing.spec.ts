import { expect, test } from './fixture';

test('the hero shows a poster, then loads the live demo once the page has', async ({
  page
}) => {
  await page.goto('/');
  const demo = page.locator('[data-demo]');
  expect(
    await demo.evaluate((el) => getComputedStyle(el).backgroundImage)
  ).toMatch(/whiskey-poster/);

  const frame = demo.locator('iframe');
  await expect(frame).toHaveAttribute('src', 'https://whiskey.fm/');
  await expect(frame).toHaveAttribute('data-ready', '');
  await expect(frame).toHaveCSS('opacity', '1');
});

test('a clip gets its poster as it nears the screen, at a size reserved up front', async ({
  page
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/');
  const film = page.locator('video[controls]');
  await expect(film).not.toHaveAttribute('poster');
  expect(
    await film.evaluate((v: HTMLVideoElement) => v.clientWidth / v.clientHeight)
  ).toBeCloseTo(16 / 9, 1);

  await film.scrollIntoViewIfNeeded();
  await expect(film).toHaveAttribute('poster', /film/);
});

test('the theme preview serves modern image formats', async ({ page }) => {
  await page.goto('/');
  const shot = page.locator('[data-themes] picture').first();
  await expect(shot.locator('source[type="image/avif"]')).toBeAttached();
  await expect(shot.locator('source[type="image/webp"]')).toBeAttached();
});

test('legacy icon paths resolve', async ({ request }) => {
  for (const [path, type] of [
    ['/favicon.ico', /image\/(x-icon|vnd\.microsoft\.icon)/],
    ['/apple-touch-icon.png', /image\/png/]
  ] as const) {
    const response = await request.get(path);
    expect(response.status(), path).toBe(200);
    expect(response.headers()['content-type'], path).toMatch(type);
  }
});
