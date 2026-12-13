import { expect, test } from '@playwright/test';

import { cleanUp } from './cleanup';
import { BUILD_MS, createShow, fetchSite, readyDeployment, tag } from './helpers';

// (b) Onboarding a real public feed creates a Vercel project and builds the
// first preview there; the built site carries the show's own content.
test.afterAll(() => cleanUp({ prefix: tag('preview') }));

const text = (html: string) =>
  html
    .replace(/&amp;/g, '&')
    .replace(/&#39;|&#x27;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');

test('a pasted feed builds a real preview with the show in it', async ({ page }) => {
  test.setTimeout(BUILD_MS + 5 * 60_000);
  const { projectName } = await createShow(page, 'preview');

  const title = (await page.getByRole('heading', { level: 1 }).textContent())!.trim();
  const tagline = await page.getByLabel('Tagline').inputValue();
  expect(title).not.toBe('');
  expect(tagline).not.toBe('');

  const { url } = await readyDeployment(projectName, 'preview');
  const site = await fetchSite(url);
  expect(text(site.html)).toContain(title);
  expect(text(site.html)).toContain(tagline);
  // Built from this platform's template: the preview bridge is in every page.
  expect(site.html).toContain('starpod:theme');

  // The settings page shows that build, and the site is not live.
  await page.reload();
  await expect(page.locator('iframe[title="Your site, as last built"]')).toHaveAttribute('src', url);
  await expect(page.getByText('Your site is not live yet')).toBeVisible();
});
