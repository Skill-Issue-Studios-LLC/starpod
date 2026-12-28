import { expect, test } from './fixture';

test("the about page's platform logos turn into the gradient on hover", async ({
  page
}) => {
  await page.goto('/about');
  const link = page.getByRole('main').getByRole('link', {
    exact: true,
    name: 'Apple Podcasts'
  });
  const logo = link.locator('.platform-icon');
  const style = (name: string) =>
    logo.evaluate(
      (element, property) => getComputedStyle(element).getPropertyValue(property),
      name
    );

  // A mask, not an inline SVG, which the outlined button would stroke.
  await expect(link.locator('svg')).toHaveCount(0);
  expect(await style('mask-image')).toContain('url(');

  // The end color of the hover, so the check waits for the whole transition.
  const glow = await link.evaluate((element) => {
    const probe = document.createElement('i');
    probe.style.color = 'var(--glow-a)';
    element.append(probe);
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  });
  expect(await style('background-image')).not.toContain(glow);
  await link.hover();
  await expect.poll(() => style('background-image')).toContain(glow);
});
