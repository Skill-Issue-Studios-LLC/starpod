// What the staging specs share: tagged names, sign-in through Resend's API,
// creating a show through the UI, paying on Polar's sandbox checkout, and
// reading back what Vercel built and what our database stored.
import { createClient } from '@libsql/client';
import { createPolar } from '@polar-sh/sdk/2026-10';
import { expect, type Page } from '@playwright/test';
import { Vercel } from '@vercel/sdk';
import { Resend } from 'resend';

import { staging } from './env';

/** A real build of a generated site, queued behind others, can take a while. */
export const BUILD_MS = 12 * 60_000;

/** The run's tag on everything a spec creates; `pnpm staging:clean` keys on it. */
export const tag = (label: string) => `stg-${staging.runId}-${label}`;

/** A Resend test inbox that accepts mail and is unique to this run and label. */
export const inbox = (label: string) => `delivered+${tag(label)}@resend.dev`;

export const vercel = () => new Vercel({ bearerToken: staging.env('VERCEL_TOKEN') });
export const teamId = () => staging.env('VERCEL_TEAM_ID');
export const polar = () => createPolar({ accessToken: staging.env('POLAR_ACCESS_TOKEN'), environment: 'sandbox' });

/**
 * The sign-in link Resend sent to `email` since `since`: the newest matching
 * email in the account's sent list, then its text body.
 */
export async function sentLink(email: string, since: Date): Promise<string | undefined> {
  const resend = new Resend(staging.env('RESEND_API_KEY'));
  // Rate limits and outages are retried by the caller's poll, within its
  // deadline; anything else (a bad key) fails at once.
  const retryable = (error: { name?: string; statusCode?: number | null }) =>
    error.name === 'rate_limit_exceeded' || error.statusCode === 429 || (error.statusCode ?? 0) >= 500;
  const { data, error } = await resend.emails.list({ limit: 50 });
  if (error) {
    if (retryable(error)) return undefined;
    throw new Error(`Resend list: ${error.message}`);
  }
  const sent = data.data.find(
    (mail) => mail.to.includes(email) && new Date(mail.created_at).getTime() >= since.getTime() - 5_000
  );
  if (!sent) return undefined;
  const { data: mail, error: getError } = await resend.emails.get(sent.id);
  if (getError) {
    if (retryable(getError)) return undefined;
    throw new Error(`Resend get: ${getError.message}`);
  }
  return /https?:\/\/\S+/.exec(mail.text ?? mail.html ?? '')?.[0];
}

/** Signs in as a new account through a real email sent by Resend. */
export async function signIn(page: Page, label: string): Promise<string> {
  const email = inbox(label);
  const since = new Date();
  await page.goto('/sign-in');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Email me a link' }).click();
  await expect(page.getByRole('heading', { name: 'Check your email' })).toBeVisible();
  let link: string | undefined;
  // Resend allows a few requests a second, so this looks every 3 seconds.
  await expect
    .poll(async () => (link = await sentLink(email, since)), { timeout: 90_000, intervals: [3_000] })
    .toBeTruthy();
  await page.goto(link!);
  return email;
}

/** Islands on the page, and all of them hydrated. */
export async function hydrated(page: Page) {
  await expect(page.locator('astro-island').first()).toBeAttached({ timeout: 60_000 });
  await expect(page.locator('astro-island[ssr]')).toHaveCount(0, { timeout: 60_000 });
}

/** Signs in, which leads a new account to onboarding, and makes its first show. */
export async function createShow(page: Page, label: string) {
  const email = await signIn(page, label);
  return { email, ...(await onboard(page, label)) };
}

/** From /app/new, onboards the staging feed under a tagged slug, and lands on its settings. */
export async function onboard(page: Page, label: string) {
  const slug = tag(label);
  await expect(page).toHaveURL(/\/app\/new$/);
  // Typing before the island hydrates is lost when it does: Astro drops `ssr` once hydrated.
  await hydrated(page);
  await page.getByLabel('Your show’s name or link').fill(staging.feedUrl);
  await page.getByRole('button', { name: 'Find my show' }).click();
  await expect(page.getByLabel('Your site’s address')).toBeVisible({ timeout: 60_000 });
  await page.getByLabel('Your site’s address').fill(slug);
  await expect(page.getByText('Available.')).toBeVisible();
  await page.getByRole('button', { name: 'Create my site' }).click();
  await expect(page).toHaveURL(new RegExp(`/app/${slug}$`), { timeout: 60_000 });
  await hydrated(page);
  return { slug, projectName: `starpod-${slug}` };
}

/** A show's subscriptions at Polar: each one's status, by id. */
export async function subscriptionsOf(showId: string) {
  const { items } = await polar().subscriptions.list({ metadata: { showId }, limit: 10 });
  return Object.fromEntries(items.map((s) => [s.id, s.status]));
}

/**
 * Pays on Polar's sandbox checkout with the 4242 test card. The card fields
 * are Stripe's Payment Element, inside an iframe on Polar's page.
 */
export async function payWithTestCard(page: Page) {
  await expect(page).toHaveURL(/sandbox\.polar\.sh\/checkout\//, { timeout: 60_000 });
  // The billing address is Polar's own, on the page: a country picker, then the
  // fields that country asks for, which Polar needs to work out the tax. It
  // goes first: once a card number is in, Stripe's Link prompt can take the
  // focus, which closes an open picker.
  await pick(page, /country/i, 'United States');
  // For the US, Polar then asks for the full address, unless it refuses the
  // sale: "You already have an active subscription."
  const street = page.getByRole('textbox', { name: 'Street address' });
  await expect(street, 'is “Allow multiple subscriptions” on in Polar’s sandbox?').toBeVisible();
  await street.fill('1 Market St');
  await page.getByRole('textbox', { name: 'Postal code' }).fill('94105');
  const city = page.getByRole('textbox', { name: 'City' });
  await city.fill('San Francisco');
  await pick(page, /^State$/, 'California');
  const card = page.locator('iframe[title*="payment" i]').first().contentFrame();
  await card.getByLabel(/card number/i).fill('4242 4242 4242 4242');
  await card.getByLabel(/expiration|expiry/i).fill('12 / 34');
  // Polar's page can take the focus back as this is typed, and get the digits itself.
  const code = card.getByRole('textbox', { name: /security code|cvc/i });
  await expect(async () => {
    await city.fill('San Francisco');
    await code.fill('123');
    await expect(code).toHaveValue('123', { timeout: 1_000 });
    await expect(city).toHaveValue('San Francisco', { timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  const name = page.getByLabel(/cardholder name|name on card/i);
  if (await name.isVisible().catch(() => false)) await name.fill('Staging Tester');
  await expect(page.getByRole('combobox').filter({ hasText: 'California' })).toBeVisible();
  await page.getByRole('button', { name: /subscribe|pay|trial/i }).click();
}

/** Chooses `option` in the picker showing `label`, reopening it if it closed first. */
async function pick(page: Page, label: RegExp, option: string) {
  await expect(async () => {
    const picker = page.getByRole('combobox').filter({ hasText: label });
    if (await picker.isVisible()) await picker.click();
    await page.getByRole('option', { name: option, exact: true }).click({ timeout: 5_000 });
  }).toPass({ timeout: 30_000 });
}

/** The newest deployment of a project for a target, once Vercel calls it READY. */
/** The end of a deployment's build log and Vercel's reason, for a failure's message. */
async function buildLog(id: string): Promise<string> {
  const client = vercel();
  const [deployment, events] = await Promise.all([
    client.deployments.getDeployment({ idOrUrl: id, teamId: teamId() }).catch(() => null),
    client.deployments.getDeploymentEvents({ idOrUrl: id, teamId: teamId(), limit: 50 }).catch(() => [])
  ]);
  const reason = deployment && 'errorMessage' in deployment ? deployment.errorMessage : null;
  const lines = (Array.isArray(events) ? events : [])
    .map((event) => (event as { text?: string }).text)
    .filter(Boolean)
    .slice(-20);
  return [reason ?? 'no reason given', ...lines].join('\n');
}

export async function readyDeployment(projectName: string, target: 'preview' | 'production', after = 0) {
  const client = vercel();
  const project = await client.projects.getProject({ idOrName: projectName, teamId: teamId() });
  let url = '';
  let id = '';
  await expect
    .poll(
      async () => {
        const { deployments } = await client.deployments.getDeployments({
          projectId: project.id,
          teamId: teamId(),
          target,
          since: after || undefined,
          limit: 5
        });
        const [latest] = deployments;
        if (latest?.state === 'ERROR' || latest?.state === 'CANCELED') {
          throw new Error(
            `${target} deployment of ${projectName} ended ${latest.state}: ${await buildLog(latest.uid)}`
          );
        }
        url = latest?.state === 'READY' ? `https://${latest.url}` : '';
        id = latest?.uid ?? '';
        return url;
      },
      { timeout: BUILD_MS, intervals: [10_000] }
    )
    .toBeTruthy();
  return { projectId: project.id, id, url };
}

/**
 * What Studio reads as the deployment production serves
 * (`productionDeployment`): the project's `targets.production`, which
 * should match what the production address actually serves.
 */
export async function productionTarget(projectName: string) {
  const project = await vercel().projects.getProject({ idOrName: projectName, teamId: teamId() });
  return project.targets?.production?.id ?? null;
}

/** A built site's home page and every stylesheet it links, as text. */
export async function fetchSite(url: string) {
  const home = await fetch(url);
  expect(home.status, `${url} answers`).toBe(200);
  const html = await home.text();
  const sheets = [...html.matchAll(/<link[^>]+rel="stylesheet"[^>]*href="([^"]+)"/g)].map((m) => m[1]);
  const inline = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]);
  const linked = await Promise.all(sheets.map(async (href) => (await fetch(new URL(href, url))).text()));
  return { html, css: [...inline, ...linked].join('\n') };
}

/** The accent the theme writes for a hue, in either scheme, as minified CSS has it. */
export const accentRule = (hue: number) => new RegExp(`--accent:\\s*oklch\\((62|78)% 0?\\.15 ${hue}\\)`);

/** Our stored plan for a show, read straight from the staging database. */
export async function storedPlan(slug: string) {
  const db = createClient({
    url: staging.env('TURSO_DATABASE_URL'),
    authToken: staging.env('TURSO_AUTH_TOKEN')
  });
  try {
    const { rows } = await db.execute({
      sql: 'select id, plan_state, plan from show where slug = ?',
      args: [slug]
    });
    const [row] = rows;
    if (!row) throw new Error(`No show ${slug}`);
    return {
      id: String(row.id),
      state: String(row.plan_state),
      ...(JSON.parse(String(row.plan)) as { subscriptionId?: string; freeUntil?: number })
    };
  } finally {
    db.close();
  }
}

/** Points a show's stored plan at another subscription, leaving its state. */
export async function swapSubscription(slug: string, subscriptionId: string) {
  const db = createClient({
    url: staging.env('TURSO_DATABASE_URL'),
    authToken: staging.env('TURSO_AUTH_TOKEN')
  });
  try {
    await db.execute({
      sql: "update show set plan = json_set(plan, '$.subscriptionId', ?) where slug = ?",
      args: [subscriptionId, slug]
    });
  } finally {
    db.close();
  }
}
