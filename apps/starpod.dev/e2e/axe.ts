// axe over a page, as the public pages are checked. Kept apart from the
// specs so every one of them reads the same rules.
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';

const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

/**
 * Rules left out, each with why. Everything else must pass.
 */
export const EXCLUDED: Record<string, string> = {
  // The demo and preview frames hold a whole podcast site from another
  // origin, which the starpod package's own suite checks.
  'frame-tested': 'Another origin’s page; its own suite checks it.'
};

/**
 * axe's violations on the page, as `<rule>: <target> — <why>` lines. `within`
 * narrows it to one part, for a spec that owns a page's main and not the
 * header and footer every page shares.
 */
export async function violations(page: Page, within?: string): Promise<string[]> {
  // The page's entrance resolves out of a blur, and axe reads the color it
  // sees: half-faded text is not what anybody ends up reading. Endless ones,
  // the spinners, are left running.
  await page.evaluate(() => {
    for (const animation of document.getAnimations()) {
      if (animation.effect?.getComputedTiming().iterations !== Infinity) animation.finish();
    }
  });
  const axe = new AxeBuilder({ page }).withTags(TAGS).disableRules(Object.keys(EXCLUDED));
  const { violations: found } = await (within ? axe.include(within) : axe).analyze();
  return found.flatMap((violation) =>
    violation.nodes.map((node) => `${violation.id}: ${node.target.join(' ')} — ${node.failureSummary?.split('\n')[1] ?? ''}`)
  );
}
