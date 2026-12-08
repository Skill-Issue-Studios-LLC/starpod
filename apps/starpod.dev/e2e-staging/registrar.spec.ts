import { readFileSync } from 'node:fs';

import { expect, test, type Page } from '@playwright/test';

import { cleanUp } from './cleanup';
import { staging } from './env';
import { createShow, payWithTestCard, tag, teamId, vercel } from './helpers';

// (f) Search asks Vercel's registrar for real prices. With
// REGISTRAR_PURCHASES unset (the runner strips it), a paid purchase goes to
// the fake registrar: the order is in .data/fake-registrar.json and Vercel
// never bought the name.
test.afterAll(() => cleanUp({ prefix: tag('registrar') }));

const fakeOrders = (): Record<string, { name: string; createdAt: number }> => {
  try {
    return JSON.parse(readFileSync('.data/fake-registrar.json', 'utf8'));
  } catch {
    return {};
  }
};

const registrant = async (page: Page) => {
  await page.getByLabel('First name').fill('Staging');
  await page.getByLabel('Last name').fill('Tester');
  await page.getByLabel('Phone').fill('(415) 555-0123');
  await page.getByLabel('Street address').fill('1 Main Street');
  await page.getByLabel('City').fill('San Francisco');
  await page.getByLabel('State or region').fill('CA');
  await page.getByLabel('Postal code').fill('94107');
  await page.getByLabel('Country').selectOption('US');
};

test('real search prices, and a paid purchase that only the fake registrar sees', async ({ page }) => {
  test.setTimeout(15 * 60_000);
  await createShow(page, 'registrar');
  const label = `stgreg${staging.runId}`;
  const name = `${label}.com`;

  // What Vercel's registrar quotes, asked directly.
  const response = await fetch('https://api.vercel.com/v1/registrar/domains/search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ domains: [name] })
  });
  const [quote] = ((await response.json()) as { results: { domain: string; available: boolean; price?: number }[] }).results;
  expect(quote).toMatchObject({ domain: name, available: true });
  const price = `$${quote.price!.toFixed(2)}`;

  await page.getByLabel('Search for a name').fill(label);
  await expect(page.locator('#domain-results')).toContainText(`${price} a year`, { timeout: 30_000 });

  const started = Date.now();
  await page.getByRole('button', { name: `Choose ${name} for ${price} a year` }).click();
  await registrant(page);
  await page.getByRole('button', { name: `Pay ${price} and register` }).click();
  await payWithTestCard(page);

  await expect(page.getByTestId('domain-status')).toHaveText(/Registering your domain…|Connected/, { timeout: 2 * 60_000 });
  expect(
    Object.values(fakeOrders()).some((order) => order.name === name && order.createdAt >= started),
    'the fake registrar took the order'
  ).toBe(true);

  // Vercel never bought it: the team has no such domain, or one it did not buy.
  const owned = await vercel()
    .domains.getDomain({ domain: name, teamId: teamId() })
    .then(({ domain }) => domain)
    .catch((error: { statusCode?: number }) => {
      if (error.statusCode === 404) return null;
      throw error;
    });
  expect(owned?.boughtAt ?? null).toBeNull();
});
