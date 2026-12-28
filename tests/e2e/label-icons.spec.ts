import { expect, test } from './fixture';

// Familjen Grotesk's own metrics leave its letters low in the line, and
// Starpod overrides them (src/lib/ui-font.ts).
test('icons sit level with their labels', async ({ page }) => {
  await page.goto('/');
  test.skip(
    await page.evaluate(() => !('ascentOverride' in FontFace.prototype)),
    'Safari before 27.3 has no ascent-override'
  );
  const button = page.locator('.button-primary:visible').first();
  await expect(button).toBeVisible();

  const offset = await button.evaluate(async (element) => {
    await document.fonts.ready;
    const icon = element.querySelector('svg')!.getBoundingClientRect();
    const size = Number.parseFloat(getComputedStyle(element).fontSize);

    // An empty inline block sits on the baseline of the label's own line.
    const label = document.createElement('span');
    const mark = document.createElement('i');
    mark.style.cssText = 'display:inline-block;width:0;height:0';
    label.append(element.textContent!.trim(), mark);
    element.append(label);
    const baseline = mark.getBoundingClientRect().bottom;
    label.remove();

    // Capitals are 0.65em tall and lowercase 0.5em: the middle of the two.
    const letters = baseline - ((0.65 + 0.5) / 4) * size;
    return icon.top + icon.height / 2 - letters;
  });

  expect(Math.abs(offset)).toBeLessThan(0.75);
});
