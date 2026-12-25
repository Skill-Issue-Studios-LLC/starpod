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
