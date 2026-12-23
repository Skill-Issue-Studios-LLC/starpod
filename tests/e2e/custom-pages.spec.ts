import { expect, test } from './fixture';

test('a page from the config shows its sections and its place in the nav', async ({ page }) => {
  await page.goto('/sponsor');

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sponsor the show');
  await expect(
    page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Sponsor' })
  ).toHaveAttribute('aria-current', 'page');

  // A package's own checkout link, else the contact page.
  await expect(page.getByRole('link', { name: 'Buy now: Short read' })).toHaveAttribute(
    'href',
    'https://example.com/checkout/short'
  );
  await expect(page.getByRole('link', { name: 'Get in touch: Long read' })).toHaveAttribute('href', '/contact');

  // The sponsors come from the cast.
  await expect(page.getByRole('link', { name: /Acme Fixtures/ })).toContainText('Presented 2 episodes');

  await page.getByText('Do you read the ads?').click();
  await expect(page.getByText('every one')).toBeVisible();
});

test('the opening’s button goes to a section by its heading', async ({ page }) => {
  await page.goto('/sponsor');
  await page.getByRole('link', { name: 'See the numbers' }).click();
  await expect(page.getByRole('heading', { name: 'The numbers' })).toBeInViewport();
});

test('a sponsor written in the config has its own words, not a count', async ({ page }) => {
  await page.goto('/sponsor');
  const card = page.getByRole('link', { name: /Example Hosting/ });
  await expect(card).toContainText('Keeps the made-up servers running.');
  await expect(card).not.toContainText('Presented');
});

test('a video loads when pressed, and takes turns with the player', async ({ page }) => {
  const root = page.locator('html');
  const asked: Array<string> = [];
  page.on('request', (request) => {
    if (request.url().endsWith('.mp3?reel')) asked.push(request.url());
  });

  // From the home page, where an episode plays, to the page by its link.
  await page.goto('/');
  await page.getByRole('main').getByRole('button', { name: /^Play/ }).first().click();
  await expect(root).toHaveAttribute('data-playing', 'true');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Sponsor' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sponsor the show');

  const video = page.getByLabel('The campaign reel', { exact: true });
  const paused = () => video.evaluate((media: HTMLVideoElement) => media.paused);
  await video.scrollIntoViewIfNeeded();
  expect(asked).toEqual([]);
  expect(await video.evaluate((media: HTMLVideoElement) => media.currentSrc)).toBe('');

  await page.getByRole('button', { name: 'Play The campaign reel' }).click();
  await expect.poll(paused).toBe(false);
  expect(asked).not.toEqual([]);
  await expect(root).toHaveAttribute('data-playing', 'false');
  await expect(video).toBeFocused();

  await page.locator('.dock [data-shortcut="play"]').click();
  await expect(root).toHaveAttribute('data-playing', 'true');
  await expect.poll(paused).toBe(true);
});

test('a pause key stops a video with an episode loaded', async ({ page }) => {
  // The key itself is the system's: call what the page asks it to run.
  await page.addInitScript(() => {
    const keys: Record<string, MediaSessionActionHandler | null> = {};
    Object.assign(window, { keys });
    MediaSession.prototype.setActionHandler = (action, handler) => {
      keys[action] = handler;
    };
  });
  await page.goto('/');
  await page.getByRole('main').getByRole('button', { name: /^Play/ }).first().click();
  await expect(page.locator('html')).toHaveAttribute('data-playing', 'true');
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Sponsor' }).click();
  await page.getByRole('button', { name: 'Play The campaign reel' }).click();
  const video = page.getByLabel('The campaign reel', { exact: true });
  const paused = () => video.evaluate((media: HTMLVideoElement) => media.paused);
  await expect.poll(paused).toBe(false);
  await expect(page.locator('html')).toHaveAttribute('data-playing', 'false');

  await page.evaluate(() =>
    (window as unknown as { keys: Record<string, MediaSessionActionHandler> }).keys.pause({ action: 'pause' })
  );
  await expect.poll(paused).toBe(true);
});

test('a video in picture-in-picture stops as its page is left', async ({ browserName, page }) => {
  test.skip(browserName !== 'chromium', 'Playwright opens picture-in-picture in Chromium alone');
  await page.goto('/sponsor');
  const video = page.getByLabel('The campaign reel', { exact: true });
  await page.getByRole('button', { name: 'Play The campaign reel' }).click();
  await expect.poll(() => video.evaluate((media: HTMLVideoElement) => media.readyState)).toBeGreaterThan(0);
  const reel = await video.elementHandle();
  // The fixture's reel is sound alone, which can't leave the page: give it a picture.
  await video.evaluate(async (media: HTMLVideoElement) => {
    const canvas = document.createElement('canvas');
    const paint = canvas.getContext('2d')!;
    setInterval(() => paint.fillRect(0, 0, 9, 9), 50);
    media.srcObject = canvas.captureStream();
    await media.play();
  });
  await video.evaluate((media: HTMLVideoElement) => media.requestPictureInPicture());
  await expect.poll(() => page.evaluate(() => !!document.pictureInPictureElement)).toBe(true);
  expect(await reel!.evaluate((media) => (media as HTMLVideoElement).paused)).toBe(false);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'About' }).click();
  await expect(page).toHaveURL(/about/);
  await expect.poll(() => reel!.evaluate((media) => (media as HTMLVideoElement).paused)).toBe(true);
});

test('a page under a path with no page of its own has no crumb for it', async ({ page }) => {
  await page.goto('/events/live');
  const crumbs = page.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link');
  await expect(crumbs).toHaveCount(2);
});

test('photos keep their shape', async ({ page }) => {
  await page.goto('/sponsor');
  const photo = page.getByRole('img', { name: 'A large test picture' });
  await photo.scrollIntoViewIfNeeded();
  await expect
    .poll(() =>
      photo.evaluate((img: HTMLImageElement) =>
        img.naturalWidth
          ? Math.abs(img.clientWidth / img.clientHeight - img.naturalWidth / img.naturalHeight)
          : 1
      )
    )
    .toBeLessThan(0.02);
});

test('a page has a markdown twin, and llms.txt and the sitemap list it', async ({ request }) => {
  const twin = await request.get('/sponsor.html.md');
  expect(twin.headers()['content-type']).toContain('text/markdown');
  expect(await twin.text()).toContain('### Short read: $100 per episode');
  expect(await twin.text()).not.toMatch(/<script|javascript:/);
  expect(await (await request.get('/llms.txt')).text()).toContain('/sponsor.html.md');
  expect(await (await request.get('/sitemap-0.xml')).text()).toContain('/events/live');
});

test('questions are structured data', async ({ request }) => {
  const html = await (await request.get('/sponsor')).text();
  expect(html).toContain('"@type":"FAQPage"');
});
