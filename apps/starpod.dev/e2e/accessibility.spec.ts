// Every public page, checked with axe, and the keyboard paths axe cannot
// see: the skip link, the demo frame, and a guide's wide table.
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';

import { expect, test } from './fixture';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

/**
 * Rules left out, each with why. Everything else must pass.
 */
const EXCLUDED: Record<string, string> = {
  // The demo and preview frames hold a whole podcast site from another
  // origin, which the starpod package's own suite checks.
  'frame-tested': 'Another origin’s page; its own suite checks it.'
};

/** axe's violations on the page, as `<rule>: <target> — <why>` lines. */
async function violations(page: Page) {
  // The page's entrance resolves out of a blur, and axe reads the color it
  // sees: half-faded text is not what anybody ends up reading. Endless ones,
  // the spinners, are left running.
  await page.evaluate(() => {
    for (const animation of document.getAnimations()) {
      if (animation.effect?.getComputedTiming().iterations !== Infinity) animation.finish();
    }
  });
  const { violations } = await new AxeBuilder({ page })
    .withTags(TAGS)
    .disableRules(Object.keys(EXCLUDED))
    .analyze();
  return violations.flatMap((violation) =>
    violation.nodes.map((node) => `${violation.id}: ${node.target.join(' ')} — ${node.failureSummary?.split('\n')[1] ?? ''}`)
  );
}

test.describe('the public pages', () => {
  for (const path of ['/', '/guides', '/guides/podcast-website-builders', '/privacy', '/terms', '/sign-in', '/no-such-page']) {
    test(`${path} has no accessibility violations`, async ({ page }) => {
      await page.goto(path);
      expect(await violations(page)).toEqual([]);
    });

    test(`${path} on a phone has no accessibility violations`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(path);
      expect(await violations(page)).toEqual([]);
    });
  }

  // Not sign-in or the app: those pages put the cursor in their one field.
  for (const path of ['/', '/guides', '/guides/podcast-website-builders', '/privacy', '/terms']) {
    test(`${path} starts with a link to its main content`, async ({ page }) => {
      await page.goto(path);
      await page.keyboard.press('Tab');
      const skip = page.getByRole('link', { name: 'Skip to main content' });
      await expect(skip).toBeFocused();
      await expect(skip).toBeVisible();
      await page.keyboard.press('Enter');
      expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('MAIN');
    });
  }
});

test('the live demo lets a keyboard user past it in one step', async ({ page }) => {
  await page.goto('/');
  // The frame loads once the page has; its contents must stay out of the
  // tab order either way.
  await expect(page.locator('[data-demo] iframe')).toHaveAttribute('src', 'https://whiskey.fm/');
  await page.getByRole('link', { name: 'Take the tour' }).focus();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Open whiskey.fm in a new tab' })).toBeFocused();
});

test('a guide’s wide table and the terminal can be scrolled by keyboard', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/guides/podcast-website-builders');
  const table = page.locator('.guide table');
  await table.focus();
  await expect(table).toBeFocused();

  await page.goto('/');
  const terminal = page.locator('pre');
  await terminal.focus();
  await expect(terminal).toBeFocused();
});

test('a refused sign-in says what is wrong on the field itself', async ({ page }) => {
  await page.goto('/sign-in');
  // An address the browser's own check lets through and ours does not.
  await page.getByLabel('Email').fill('someone@localhost');
  await page.getByRole('button', { name: 'Email me a link' }).click();
  const field = page.getByLabel('Email');
  await expect(field).toBeFocused();
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(field).toHaveAccessibleDescription('That does not look like an email address.');
});

test('the sent-link page puts a screen reader on its heading', async ({ page }) => {
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(`a11y-${Date.now()}@example.com`);
  await page.getByRole('button', { name: 'Email me a link' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeFocused();
  expect(await violations(page)).toEqual([]);
});
