import { expect, hydrated, latestLink, signIn, test } from './fixture';

test('a trial site is handed over through its claim link', async ({ page, feedUrl }) => {
  test.setTimeout(90_000);
  const stamp = Date.now();
  const slug = `fixture-claim-${stamp}`;
  const builder = `builder-${stamp}@example.com`;
  const host = `host-${stamp}@example.com`;

  // The builder onboards the show and waits for its first preview.
  await signIn(page, builder);
  await hydrated(page);
  await page.getByLabel('Your show’s name or link').fill(feedUrl);
  await page.getByRole('button', { name: 'Find my show' }).click();
  await page.getByLabel('Your site’s address').fill(slug);
  await expect(page.getByText('Available.')).toBeVisible();
  await page.getByRole('button', { name: 'Create my site' }).click();
  await expect(page).toHaveURL(new RegExp(`/app/${slug}$`));
  await hydrated(page);
  await expect(page.getByText('Your site is not live yet')).toBeVisible({ timeout: 15_000 });

  // From the Plan section, a claim link; a new one replaces it.
  const plan = page.locator('#plan');
  await plan.getByRole('button', { name: 'Create link' }).click();
  const link = plan.getByRole('textbox', { name: 'Claim link' });
  await expect(link).toHaveValue(/\/claim\/[\w-]{43}$/);
  const first = await link.inputValue();
  await plan.getByRole('button', { name: 'Make a new link' }).click();
  await expect(link).not.toHaveValue(first);
  const claimUrl = await link.inputValue();
  // The link survives a reload.
  await page.reload();
  await expect(page.locator('#plan').getByRole('textbox', { name: 'Claim link' })).toHaveValue(claimUrl);
  // The replaced link is gone.
  expect((await page.request.get(first)).status()).toBe(404);

  // The host opens it signed out: their site, and a way to claim it.
  await page.context().clearCookies();
  await page.goto(claimUrl);
  await expect(page.getByRole('heading', { name: 'The Fixture Show' })).toBeVisible();
  await expect(page.getByText('A Starpod site for The Fixture Show')).toBeVisible();
  await expect(page.locator('iframe[title="The Fixture Show, as previewed"]')).toBeVisible();
  await expect(page.getByText('Standard is $19 a month to go live on your own domain, and your first show gets 14 days free.')).toBeVisible();
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/claim-page.png` });

  // A sign-in link that was used or has expired comes back here with an error.
  await page.goto(`${claimUrl}?error=INVALID_TOKEN`);
  await expect(page.getByRole('alert')).toHaveText('That sign-in link was used or has expired. Press Claim this site to get a new one.');

  await page.getByRole('link', { name: 'Claim this site' }).click();
  await expect(page).toHaveURL(/\/sign-in\?next=/);
  await page.getByLabel('Email').fill(host);
  await page.getByRole('button', { name: 'Email me a link' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  await expect.poll(() => latestLink(host)).toBeTruthy();
  await page.goto(latestLink(host)!);

  // Back on the claim page, signed in.
  await expect(page).toHaveURL(claimUrl);
  await expect(page.getByText(`It joins ${host}’s shows.`)).toBeVisible();
  await page.getByRole('button', { name: 'Claim this site' }).click();
  await expect(page).toHaveURL(new RegExp(`/app/${slug}$`));
  await hydrated(page);
  await expect(page.getByText(/^You’re previewing for free\. Start Standard to publish your site .* free for 14 days, then \$19 a month\./)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start 14-day free trial' })).toBeVisible();
  // The host's show now, with no link out.
  await expect(page.locator('#plan').getByRole('button', { name: 'Create link' })).toBeVisible();

  // The link is spent, and the builder no longer has the show.
  const response = await page.goto(claimUrl);
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'This link was used or withdrawn' })).toBeVisible();

  await page.context().clearCookies();
  const before = latestLink(builder);
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(builder);
  await page.getByRole('button', { name: 'Email me a link' }).click();
  let fresh: string | undefined;
  await expect
    .poll(() => {
      const link = latestLink(builder);
      fresh = link && link !== before ? link : undefined;
      return fresh;
    })
    .toBeTruthy();
  await page.goto(fresh!);
  const gone = await page.goto(`/app/${slug}`);
  expect(gone?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'No show here' })).toBeVisible();
});

test('a withdrawn claim link is not found', async ({ page, feedUrl }) => {
  const slug = `fixture-withdrawn-${Date.now()}`;
  await signIn(page, `withdraws-${Date.now()}@example.com`);
  await hydrated(page);
  await page.getByLabel('Your show’s name or link').fill(feedUrl);
  await page.getByRole('button', { name: 'Find my show' }).click();
  await page.getByLabel('Your site’s address').fill(slug);
  await expect(page.getByText('Available.')).toBeVisible();
  await page.getByRole('button', { name: 'Create my site' }).click();
  await expect(page).toHaveURL(new RegExp(`/app/${slug}$`));
  await hydrated(page);

  const plan = page.locator('#plan');
  await plan.getByRole('button', { name: 'Create link' }).click();
  const claimUrl = await plan.getByRole('textbox', { name: 'Claim link' }).inputValue();
  await plan.getByRole('button', { name: 'Withdraw' }).click();
  await expect(plan.getByRole('button', { name: 'Create link' })).toBeVisible();

  const response = await page.goto(claimUrl);
  expect(response?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'This link was used or withdrawn' })).toBeVisible();
});
