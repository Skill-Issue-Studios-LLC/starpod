import { expect, test } from '@playwright/test';
import { list } from '@vercel/blob';

import { cleanUp } from './cleanup';
import { staging } from './env';
import {
  accentRule,
  BUILD_MS,
  createShow,
  fetchSite,
  hydrated,
  onboard,
  payWithTestCard,
  polar,
  productionTarget,
  readyDeployment,
  signIn,
  storedPlan,
  subscriptionsOf,
  swapSubscription,
  tag,
  teamId,
  vercel
} from './helpers';

// One show's whole life, because every build is a real one on Vercel: one
// preview and one production build, plus two static pages (the project's
// placeholder and the offline page). A new check belongs on those; a new show
// costs its own, as the host's second one does: a preview, which has to finish
// before it can be paid for, and a production build, which nothing waits for.
//
// The rebuilds when a domain goes live or is removed on a published site send
// the same production build again, so tests/domains.test.ts covers them. The
// sandbox has no clock to fast-forward a renewal, so a failed renewal (past
// due), a trial's first one too, is covered by tests/polar.test.ts with
// signed payloads. A trial itself can be ended early.
//
// The tags of the host and the second show start with the builder's, so this
// sweeps them all.
test.afterAll(() => cleanUp({ prefix: tag('show') }));

// A 1×1 PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);

const text = (html: string) =>
  html
    .replace(/&amp;/g, '&')
    .replace(/&#39;|&#x27;|&apos;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');

/** Waits until `address` itself (not a redirect from it) serves a page with `content`. */
const serves = (address: string, content: string) =>
  expect
    .poll(
      async () => {
        const response = await fetch(address).catch(() => null);
        if (!response || new URL(response.url).origin !== address) return false;
        // A body cut off mid-read is one more try, not a failed poll.
        return (await response.text().catch(() => '')).includes(content);
      },
      { message: `${address} serves “${content}”`, timeout: 5 * 60_000, intervals: [10_000] }
    )
    .toBe(true);

test('a show is previewed, claimed, paid for, published on its domain, ended, and deleted', async ({
  page: builder,
  browser,
  baseURL
}) => {
  test.setTimeout(3 * BUILD_MS + 20 * 60_000);
  const { slug, projectName, email: builderEmail } = await createShow(builder, 'show');
  const { id: showId } = await storedPlan(slug);

  await test.step('the pasted feed builds a real preview with the show in it', async () => {
    const title = (await builder.getByRole('heading', { level: 1 }).textContent())!.trim();
    const tagline = await builder.getByLabel('Tagline').inputValue();
    expect(title).not.toBe('');
    expect(tagline).not.toBe('');

    const { url } = await readyDeployment(projectName, 'preview');
    const site = await fetchSite(url);
    expect(text(site.html)).toContain(title);
    expect(text(site.html)).toContain(tagline);
    // Built from this platform's template: the preview bridge is in every page.
    expect(site.html).toContain('starpod:theme');

    // The settings page shows that build, and the site is not live.
    await builder.reload();
    await hydrated(builder);
    await expect(builder.locator('iframe[title="Your site, as last built"]')).toHaveAttribute('src', url);
    await expect(builder.getByText('Your site is not live yet')).toBeVisible();
  });

  const context = await browser.newContext({ baseURL });
  const host = await context.newPage();
  let hostEmail = '';

  await test.step('the host claims it while the builder has a checkout open', async () => {
    const plan = builder.locator('#plan');
    await plan.getByRole('button', { name: 'Create link' }).click();
    const link = plan.getByRole('textbox', { name: 'Claim link' });
    await expect(link).toHaveValue(/\/claim\/[\w-]{43}$/);
    const claimUrl = await link.inputValue();
    await builder.getByRole('button', { name: 'Start 14-day free trial' }).click();
    await expect(builder).toHaveURL(/sandbox\.polar\.sh\/checkout\//, { timeout: 60_000 });

    hostEmail = await signIn(host, 'showhost');
    await host.goto(claimUrl);
    await host.getByRole('button', { name: 'Claim this site' }).click();
    await expect(host).toHaveURL(new RegExp(`/app/${slug}$`), { timeout: 60_000 });
    await hydrated(host);
  });

  const late = await test.step('the builder’s late payment grants nothing and is revoked', async () => {
    await payWithTestCard(builder);
    const subscriptions = async () => (await polar().subscriptions.list({ metadata: { showId }, limit: 10 })).items;
    await expect
      .poll(async () => (await subscriptions()).map((s) => s.status), { timeout: 2 * 60_000, intervals: [3_000] })
      .toEqual(['canceled']);
    const [subscription] = await subscriptions();
    expect(subscription.customer.email).toBe(builderEmail);
    expect((await storedPlan(slug)).state).toBe('trial');
    return subscription;
  });

  const tagline = `Staging run ${staging.runId}, built for real.`;
  await test.step('the host edits it, with a photo stored in Blob', async () => {
    await host.getByLabel('Tagline').fill(tagline);
    await host.getByRole('radio', { name: 'Coral' }).click();

    const uploaded = host.waitForResponse((response) => response.url().endsWith('/photo'), { timeout: 60_000 });
    // A host's photo is set on their own page.
    await host.locator('#people li a').first().click();
    await expect(host).toHaveURL(new RegExp(`/app/${slug}/people/`));
    await host.locator('input[type="file"]').first().setInputFiles({
      name: 'host.png',
      mimeType: 'image/png',
      buffer: PNG
    });
    const { url: photo } = (await (await uploaded).json()) as { url: string };
    expect(new URL(photo).hostname).toMatch(/\.blob\.vercel-storage\.com$/);
    const stored = await fetch(photo);
    expect(stored.status).toBe(200);
    expect(Buffer.from(await stored.arrayBuffer()).equals(PNG)).toBe(true);
    await expect(host.getByRole('status').filter({ hasText: 'Saved' })).toBeVisible();
    await host.getByRole('link', { name: 'All people' }).click();
  });

  // Connected before subscribing, so the one production build is made for it.
  const apex = staging.env('STAGING_DOMAIN');
  const label = tag('show');
  const domain = `${label}.${apex}`;
  const recordIds = await test.step('a domain connects once its DNS records are made', async () => {
    await host.getByLabel('Your domain').fill(domain);
    await host.getByRole('button', { name: 'Connect', exact: true }).click();
    const status = host.getByTestId('domain-status');
    await expect(status).toBeVisible({ timeout: 60_000 });

    const client = vercel();
    // Vercel may answer an accepted create with no uid: found by its name
    // then, paging back through the zone (`until` = the page's `next`).
    const idOf = async (uid: string | undefined, name: string, type: string) => {
      let id = uid;
      let until: string | undefined;
      while (!id) {
        const page = await client.dns.getRecords({ domain: apex, teamId: teamId(), limit: '100', until });
        if (typeof page !== 'object') break;
        id = page.records.find((r) => r.name === name && r.type === type)?.id;
        const next = 'pagination' in page ? page.pagination.next : null;
        if (next === null) break;
        until = String(next);
      }
      expect(id, `the ${type} record made for the domain is found`).toBeTruthy();
      return id!;
    };

    // First the TXT record that shows the domain is theirs.
    const shown = host.getByText(/^starpod-verify=/).filter({ visible: true });
    const proof = await client.dns.createRecord({
      domain: apex,
      teamId: teamId(),
      requestBody: { name: `_starpod.${label}`, type: 'TXT', value: (await shown.innerText()).trim(), ttl: 60 }
    });
    await expect(status).toHaveText('Waiting for your DNS…', { timeout: 10 * 60_000 });
    const proofId = await idOf(proof.uid, `_starpod.${label}`, 'TXT');

    // The record Vercel recommends for this subdomain, made where its DNS lives.
    const config = await client.domains.getDomainConfig({ domain, projectIdOrName: projectName, teamId: teamId() });
    const [cname] = [...config.recommendedCNAME].sort((a, b) => a.rank - b.rank);
    expect(cname?.value, 'Vercel recommends a CNAME').toBeTruthy();
    const record = await client.dns.createRecord({
      domain: apex,
      teamId: teamId(),
      requestBody: { name: label, type: 'CNAME', value: cname!.value.replace(/\.$/, ''), ttl: 60 }
    });
    await expect(status).toHaveText('Connected — goes live when you start Standard', { timeout: 10 * 60_000 });

    return [await idOf(record.uid, label, 'CNAME'), proofId];
  });

  const free = `https://${slug}.${staging.env('SITES_DOMAIN')}`;
  const own = `https://${domain}`;
  await test.step('subscribing publishes the edits, at the free address and the domain', async () => {
    const paidAt = Date.now();
    await host.getByRole('button', { name: 'Start 14-day free trial' }).click();
    await payWithTestCard(host);

    // Back from checkout: the page waits for the webhook, then publishes.
    await expect(host).toHaveURL(new RegExp(`/app/${slug}`), { timeout: 60_000 });
    await expect(host.getByText('You’re on Standard. Thank you.')).toBeVisible();
    await expect.poll(async () => (await storedPlan(slug)).state, { timeout: 60_000 }).toBe('active');
    await expect(host.getByText('Live', { exact: true })).toBeVisible({ timeout: BUILD_MS });

    const { id: live, url } = await readyDeployment(projectName, 'production', paidAt);
    const site = await fetchSite(url);
    expect(site.html).toContain(tagline);
    expect(site.html).toContain(own);
    expect(site.css).toMatch(accentRule(35));

    // At both addresses, once Vercel has their certificates.
    await serves(free, tagline);
    await serves(own, tagline);
    // And the deployment Studio reads as production's is that build.
    expect(await productionTarget(projectName)).toBe(live);

    await host.goto(`/app/${slug}`);
    await expect(host.getByTestId('domain-status')).toHaveText('Connected — HTTPS is on');
  });

  const { subscriptionId, freeUntil } = await storedPlan(slug);
  expect(subscriptionId).toBeTruthy();
  await test.step('it is free for 14 days, and stays live if canceled meanwhile', async () => {
    const trial = await polar().subscriptions.get(subscriptionId!);
    expect(trial.status).toBe('trialing');
    expect(freeUntil).toBe(Date.parse(trial.trial_end!));
    expect(Math.round((freeUntil! - Date.parse(trial.created_at)) / 86_400_000)).toBe(14);
    await expect(host.locator('#plan')).toContainText(/Standard, free until \w+ \d+.* \S+, then \$19 a month/);

    const canceled = await polar().subscriptions.update(subscriptionId!, { cancel_at_period_end: true });
    expect(canceled.status).toBe('trialing');
    expect(Date.parse(canceled.ends_at!), 'it ends with the trial').toBe(freeUntil);
    await polar().subscriptions.update(subscriptionId!, { cancel_at_period_end: false });
  });

  await test.step('the card is charged when the trial ends, and the site stays live', async () => {
    await polar().subscriptions.update(subscriptionId!, { trial_end: 'now' });
    await expect
      .poll(async () => (await polar().subscriptions.get(subscriptionId!)).status, { timeout: 2 * 60_000, intervals: [3_000] })
      .toBe('active');
    expect(await storedPlan(slug)).toMatchObject({ state: 'active', subscriptionId });
  });

  await test.step('Manage billing opens only the host’s own portal', async () => {
    // As if the host had paid with the builder's email: Polar puts a checkout
    // on whichever customer has the email typed there, without verifying it.
    await swapSubscription(slug, late.id);
    try {
      const refused = await host.request.get(`/api/shows/${showId}/billing`, { maxRedirects: 0 });
      expect(refused.status()).toBe(403);
      expect(await refused.text()).toContain('paid for with a different email address');
    } finally {
      await swapSubscription(slug, subscriptionId!);
    }

    await host.reload();
    await host.getByRole('link', { name: 'Manage billing' }).click();
    await expect(host).toHaveURL(/sandbox\.polar\.sh\/.*portal/, { timeout: 60_000 });
  });

  const second = await test.step('the host pays for a second show, and keeps both', async () => {
    await host.goto('/app/new');
    const { slug: secondSlug } = await onboard(host, 'show2');
    // Shown once the first preview is built.
    await host.getByRole('button', { name: 'Start Standard — $19/mo' }).click({ timeout: BUILD_MS });
    await payWithTestCard(host);
    await expect(host).toHaveURL(new RegExp(`/app/${secondSlug}`), { timeout: 60_000 });
    await expect.poll(async () => (await storedPlan(secondSlug)).state, { timeout: 2 * 60_000 }).toBe('active');

    const bought = await storedPlan(secondSlug);
    expect(bought.subscriptionId).not.toBe(subscriptionId);
    const [one, two] = await Promise.all(
      [subscriptionId!, bought.subscriptionId!].map((id) => polar().subscriptions.get(id))
    );
    expect([one.status, two.status]).toEqual(['active', 'active']);
    expect(two.customer_id, 'Polar has them as one customer').toBe(one.customer_id);
    expect(await storedPlan(slug)).toMatchObject({ state: 'active', subscriptionId });
    return { slug: secondSlug, id: bought.id, subscriptionId: bought.subscriptionId! };
  });

  await test.step('a second payment for one show is canceled, and the first stays', async () => {
    // Studio opens one checkout at a time, so this one is made as Studio makes them.
    const first = await polar().subscriptions.get(subscriptionId!);
    const back = new URL(`/app/${slug}`, baseURL).href;
    const checkout = await polar().checkouts.create({
      products: [first.product_id],
      customer_email: hostEmail,
      success_url: back,
      return_url: back,
      metadata: first.metadata
    });
    await host.goto(checkout.url);
    await payWithTestCard(host);

    // The builder's late one, this one, and the first.
    await expect
      .poll(async () => Object.values(await subscriptionsOf(showId)).sort(), {
        timeout: 3 * 60_000,
        intervals: [3_000]
      })
      .toEqual(['active', 'canceled', 'canceled']);
    expect((await subscriptionsOf(showId))[subscriptionId!]).toBe('active');
    expect(await storedPlan(slug)).toMatchObject({ state: 'active', subscriptionId });
    expect(await subscriptionsOf(second.id)).toEqual({ [second.subscriptionId]: 'active' });
  });

  await test.step('Polar ending the subscription takes the site offline', async () => {
    const revokedAt = Date.now();
    await polar().subscriptions.revoke(subscriptionId!);
    await expect.poll(async () => (await storedPlan(slug)).state, { timeout: 2 * 60_000 }).toBe('canceled');
    await host.goto(`/app/${slug}`);
    await expect(host.getByText('Standard has ended, so your site is offline.', { exact: false })).toBeVisible();

    const offline = await readyDeployment(projectName, 'production', revokedAt);
    expect(await fetch(offline.url).then((r) => r.text())).toContain('site is offline');
    await serves(free, 'site is offline');
    await serves(own, 'site is offline');
    expect(await productionTarget(projectName)).toBe(offline.id);
    // The host's other show is still paid for.
    expect(await storedPlan(second.slug)).toMatchObject({ state: 'active', subscriptionId: second.subscriptionId });
  });

  await test.step('the domain is removed', async () => {
    // The records go before Studio lets the name go: removed while the show
    // still claims it, nothing can claim the name and inherit its routing.
    for (const recordId of recordIds) await vercel().dns.removeRecord({ domain: apex, recordId, teamId: teamId() });
    await hydrated(host);
    await host.getByRole('button', { name: 'Remove', exact: true }).click();
    await host.getByRole('button', { name: 'Yes, remove it' }).click();
    await expect(host.getByRole('heading', { name: 'Connect a domain you own' })).toBeVisible();
  });

  await test.step('the host deletes it, and its project and photo are gone', async () => {
    const photos = async () =>
      (await list({ prefix: `photos/people/${showId}/`, token: staging.env('BLOB_READ_WRITE_TOKEN') })).blobs.length;
    const project = (name: string) =>
      vercel()
        .projects.getProject({ idOrName: name, teamId: teamId() })
        .then(
          () => 200,
          (error: { statusCode?: number }) => error.statusCode
        );
    expect(await photos()).toBe(1);
    expect(await project(projectName)).toBe(200);

    await host.goto(`/app/${slug}`);
    await hydrated(host);
    const section = host.locator('#delete');
    await section.getByRole('button', { name: 'Delete this show…' }).click();
    await section.getByLabel(`Type ${slug} to delete this show for good.`).fill(slug);
    await section.getByRole('button', { name: 'Delete for good' }).click();
    await expect(host).toHaveURL(/\/app\?deleted$/, { timeout: 60_000 });
    await expect(host.getByRole('status')).toContainText('Your show is deleted.');

    // The request did it all: no hourly pass runs here.
    expect(await project(projectName)).toBe(404);
    expect(await photos()).toBe(0);
    expect((await host.goto(`/app/${slug}`))?.status()).toBe(404);
    // The host's other show is untouched, and still paid for.
    expect(await project(`starpod-${second.slug}`)).toBe(200);
    expect(await storedPlan(second.slug)).toMatchObject({ state: 'active', subscriptionId: second.subscriptionId });
  });
  await context.close();
});
