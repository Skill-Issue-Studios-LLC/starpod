import { readFileSync } from 'node:fs';

import type { Page } from '@playwright/test';

import { expect, test } from './fixture';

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
async function signIn(page: Page, plan: 'active' | 'trial', feed: string) {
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
  await page.goto(`/dev/domain?${new URLSearchParams({ plan, feed })}`);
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

/** Adds the TXT record that shows the domain is the show's. */
const prove = async (page: Page, name: string) => {
  expect((await page.request.post(`/api/dev/domains/${name}/prove`)).status()).toBe(204);
  // Back on the tab, which checks at once instead of at the next poll.
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
};

const unique = () =>
  `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

test('connects a domain the show owns and moves the site to it', async ({ page, feedUrl }) => {
  // Two rounds of DNS, each found by a check up to 10 seconds later.
  test.setTimeout(60_000);
  await signIn(page, 'active', feedUrl);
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

  // First the record that shows the domain is theirs, and nothing else.
  const status = page.getByTestId('domain-status');
  await expect(status).toHaveText('Waiting for your TXT record…');
  await expect(page.getByText(/Step 1 of 2/)).toBeVisible();
  await expect(page.getByText(/^starpod-verify=[0-9a-f]{40}$/).filter({ visible: true })).toBeVisible();
  await expect(page.getByText('76.76.21.21').filter({ visible: true })).toHaveCount(0);
  await shot(page, '2-prove');
  await prove(page, name);

  await expect(status).toHaveText('Waiting for your DNS…', { timeout: 15_000 });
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

test('names a stray record and the provider to fix it at', async ({ page, feedUrl }) => {
  // Two rounds of DNS, each found by a check up to 10 seconds later.
  test.setTimeout(60_000);
  await signIn(page, 'trial', feedUrl);
  const stray = `stray${unique()}.com`;
  await page.getByLabel('Your domain').fill(stray);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByTestId('domain-status')).toHaveText('Waiting for your TXT record…');
  await prove(page, stray);
  await expect(page.getByTestId('domain-status')).toHaveText(
    'Found an old record pointing elsewhere — remove it',
    { timeout: 15_000 }
  );
  await shot(page, '4-stray-record');
  await page.getByRole('button', { name: 'Remove' }).click();
  await page.getByRole('button', { name: 'Yes, remove it' }).click();

  const proxied = `cloudflare${unique()}.com`;
  await page.getByLabel('Your domain').fill(proxied);
  await page.getByRole('button', { name: 'Connect', exact: true }).click();
  await expect(page.getByTestId('domain-status')).toHaveText('Waiting for your TXT record…');
  await prove(page, proxied);
  await expect(page.getByTestId('domain-status')).toHaveText(
    'Turn off Cloudflare’s proxy',
    { timeout: 15_000 }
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
