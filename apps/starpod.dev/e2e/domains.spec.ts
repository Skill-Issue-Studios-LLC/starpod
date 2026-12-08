import { readFileSync } from 'node:fs';

import { expect, test, type Page } from '@playwright/test';

// The domain section on the fake platform, through the dev page that
// mounts it (/dev/domain). Start the dev server first, as the sign-in spec
// notes: Playwright reuses a running one outside CI.
// SHOTS=<dir> saves a screenshot of each state; E2E_WIDTH sets the width.
const width = Number(process.env.E2E_WIDTH ?? 1440);
test.use({ viewport: { width, height: width < 600 ? 844 : 900 } });

const readJson = <T>(path: string, fallback: T): T => {
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as T;
  } catch {
    return fallback;
  }
};

async function shot(page: Page, name: string) {
  if (!process.env.SHOTS) return;
  await page.addStyleTag({
    content: 'astro-dev-toolbar { display: none !important; }'
  });
  await page.screenshot({
    path: `${process.env.SHOTS}/${name}-${width}.png`,
    fullPage: true
  });
}

/** Signs a new user in through the fake mailer and opens the domain section. */
async function signIn(page: Page, plan: 'active' | 'trial') {
  const email = `domains-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`;
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Email me a link' }).click();
  await expect
    .poll(() => readJson<Record<string, string>>('.data/mail.json', {})[email])
    .toBeTruthy();
  await page.goto(
    readJson<Record<string, string>>('.data/mail.json', {})[email]
  );
  await expect(page).toHaveURL(/\/app\/new$/);
  await page.goto(`/dev/domain?plan=${plan}`);
  await expect(
    page.getByRole('heading', { name: 'Domain', exact: true })
  ).toBeVisible();
  return email;
}

const productionUrls = () =>
  Object.values(
    readJson<{
      deployments: Record<string, { target: string; siteUrl?: string }>;
    }>('.data/fake-hosting.json', {
      deployments: {}
    }).deployments
  )
    .filter((d) => d.target === 'production')
    .map((d) => d.siteUrl);

const unique = () =>
  `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

const registrant = async (page: Page) => {
  await page.getByLabel('First name').fill('Ada');
  await page.getByLabel('Last name').fill('Lovelace');
  await page.getByLabel('Phone').fill('(415) 555-0123');
  await page.getByLabel('Street address').fill('1 Main Street');
  await page.getByLabel('City').fill('San Francisco');
  await page.getByLabel('State or region').fill('CA');
  await page.getByLabel('Postal code').fill('94107');
  await page.getByLabel('Country').selectOption('US');
};

test('connects a domain the show owns and moves the site to it', async ({
  page
}) => {
  await signIn(page, 'active');
  await expect(
    page.getByText(/Standard doesn’t include a domain/)
  ).toBeVisible();
  await shot(page, '1-empty');

  const name = `e2e${unique()}.fm`;
  await page.getByLabel('Your domain').fill(`https://www.${name}/episodes`);
  await expect(
    page.getByText(`We will connect ${name} and send www.${name} to it.`)
  ).toBeVisible();
  await page.getByRole('button', { name: 'Connect', exact: true }).click();

  const status = page.getByTestId('domain-status');
  await expect(status).toHaveText('Waiting for your DNS…');
  const table = page.locator('table');
  if (width >= 640) {
    await expect(table.getByRole('row')).toHaveCount(3);
    await expect(table).toContainText('76.76.21.21');
    await expect(table).toContainText('cname.vercel-dns.com');
  } else {
    await expect(page.getByText('A record')).toBeVisible();
    await expect(page.getByText('CNAME record')).toBeVisible();
  }
  await expect(page.getByText(`www.${name} redirects here.`)).toBeVisible();
  await shot(page, '2-awaiting-dns');

  expect(
    (await page.request.post(`/api/dev/domains/${name}/verify`)).status()
  ).toBe(204);
  await expect(status).toHaveText('Connected — HTTPS is on', {
    timeout: 15_000
  });
  await shot(page, '3-connected');
  expect(productionUrls()).toContain(`https://${name}`);

  await page.reload();
  await expect(page.getByTestId('dev-site-url')).toHaveText(`https://${name}`);
  await expect(page.getByTestId('dev-deployments')).toContainText('production');

  await page.getByRole('button', { name: 'Remove' }).click();
  await page.getByRole('button', { name: 'Yes, remove it' }).click();
  await expect(
    page.getByRole('heading', { name: 'Connect a domain you own' })
  ).toBeVisible();
});

test('names a stray record and the provider to fix it at', async ({ page }) => {
  await signIn(page, 'trial');
  await page.getByLabel('Your domain').fill(`stray${unique()}.com`);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByTestId('domain-status')).toHaveText(
    'Found an old record pointing elsewhere — remove it'
  );
  await shot(page, '4-stray-record');
  await page.getByRole('button', { name: 'Remove' }).click();
  await page.getByRole('button', { name: 'Yes, remove it' }).click();

  await page.getByLabel('Your domain').fill(`cloudflare${unique()}.com`);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByTestId('domain-status')).toHaveText(
    'Turn off Cloudflare’s proxy'
  );
  await expect(
    page.getByRole('link', { name: /How to add records at Cloudflare/ })
  ).toBeVisible();
  await expect(
    page.getByText(
      /Once it connects, your site moves here when you start Standard/
    )
  ).toBeVisible();
  await shot(page, '5-cloudflare-proxy');
});

test('buys a domain: search, registrant, checkout, registering, live', async ({
  page
}) => {
  await signIn(page, 'active');
  const label = `e2ebuy${unique()}`;
  await page.getByLabel('Search for a name').fill(label);
  const results = page.locator('#domain-results');
  await expect(results).toContainText(`${label}.com`);
  await expect(results).toContainText('$11.25 a year');
  await expect(results).toContainText(`${label}.audio`);
  await shot(page, '6-search');

  await page
    .getByRole('button', { name: `Choose ${label}.fm for $89.00 a year` })
    .click();
  await expect(
    page.getByText('Domains are registered to you, so these are your details.')
  ).toBeVisible();
  await expect(page.getByLabel('Email')).not.toHaveValue('');
  await registrant(page);
  await expect(page.getByText('We will send +14155550123.')).toBeVisible();
  await shot(page, '7-registrant');
  await page.getByRole('button', { name: 'Pay $89.00 and register' }).click();

  const status = page.getByTestId('domain-status');
  await expect(status).toHaveText('Registering your domain…');
  await expect(page).not.toHaveURL(/domain=/);
  await shot(page, '8-registering');
  await expect(status).toHaveText('Connected — HTTPS is on', {
    timeout: 15_000
  });
  await expect(page.getByText(/It renews on/)).toBeVisible();
  await shot(page, '9-bought-live');
  expect(productionUrls()).toContain(`https://${label}.fm`);
  await expect(page.getByRole('button', { name: 'Remove' })).toHaveCount(0);
});

test('shows a taken name as unavailable', async ({ page }) => {
  await signIn(page, 'trial');
  const label = `taken${unique()}`;
  await page.getByLabel('Search for a name').fill(label);
  const row = page.locator('#domain-results li', { hasText: `${label}.com` });
  await expect(row).toContainText('Taken');
  await expect(row.getByRole('button')).toHaveCount(0);
});

test('a price that moved after payment fails clearly and refunds', async ({
  page
}) => {
  await signIn(page, 'trial');
  const label = `repriced${unique()}`;
  await page.getByLabel('Search for a name').fill(label);
  await page.getByRole('button', { name: `Choose ${label}.com` }).click();
  await registrant(page);
  await page.getByRole('button', { name: 'Pay $11.25 and register' }).click();

  await expect(page.getByTestId('domain-status')).toHaveText(
    'The registrar’s price changed after you paid, so we did not buy it'
  );
  await expect(
    page.getByText(/We refunded your payment in full/)
  ).toBeVisible();
  // The two ways to get a domain are back, to try another name.
  await expect(
    page.getByRole('heading', { name: 'Find a new domain' })
  ).toBeVisible();
  await shot(page, '10-price-mismatch');
  expect(
    readJson<{ refunds: string[] }>('.data/fake-billing.json', { refunds: [] })
      .refunds.length
  ).toBeGreaterThan(0);
});
