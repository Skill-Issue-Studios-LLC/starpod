import { Vercel } from '@vercel/sdk';

import { blobStorage } from './blob-storage';
import { dohDns } from './doh-dns';
import { fakeBilling, fakeCheckoutSession } from './fake/billing';
import { fakeDns, fakeHosting, verifyFakeDomain } from './fake/hosting';
import { fakeMailer } from './fake/mailer';
import { fakeRegistrar } from './fake/registrar';
import { fakeStorage } from './fake/storage';
import { resendMailer } from './resend-mailer';
import { stripeBilling } from './stripe-billing';
import type { Platform, Registrar } from './types';
import { vercelHosting } from './vercel-hosting';
import { vercelRegistrar } from './vercel-registrar';

// The one place that decides real or fake: each system is real when its key
// is set. Nothing else reads these variables.
const env = process.env;

/**
 * Searching Vercel's registrar is free, so it is real whenever Vercel is.
 * Buying spends the team's money, so it is real only with
 * REGISTRAR_PURCHASES=live; otherwise the fake takes the order at the price
 * the real search quoted.
 */
function registrar(): Registrar {
  if (!env.VERCEL_TOKEN) return fakeRegistrar;
  const real = vercelRegistrar(env.VERCEL_TOKEN, env.VERCEL_TEAM_ID);
  return env.REGISTRAR_PURCHASES === 'live'
    ? real
    : { search: real.search, buy: fakeRegistrar.buy, orderStatus: fakeRegistrar.orderStatus };
}

/** The dashboard's own origin: the only page allowed to restyle a preview. */
export const DASHBOARD_ORIGIN = new URL(env.BETTER_AUTH_URL ?? 'https://starpod.dev').origin;

/** Where shows live: `<slug>.<SITES_DOMAIN>`. */
export const SITES_DOMAIN = env.SITES_DOMAIN ?? 'starpod.dev';

const vercel = env.VERCEL_TOKEN ? new Vercel({ bearerToken: env.VERCEL_TOKEN }) : null;

export const platform: Platform = {
  hosting: vercel
    ? vercelHosting(vercel, env.VERCEL_TEAM_ID, SITES_DOMAIN)
    : fakeHosting(env.FAKE_SITE_URL ?? 'https://whiskey.fm'),
  registrar: registrar(),
  // Real DNS only makes sense for domains the real host knows about.
  dns: vercel ? dohDns : fakeDns,
  billing: env.STRIPE_SECRET_KEY
    ? stripeBilling(env.STRIPE_SECRET_KEY, env.STRIPE_WEBHOOK_SECRET ?? '')
    : fakeBilling,
  mailer: env.RESEND_API_KEY
    ? resendMailer(env.RESEND_API_KEY, env.MAIL_FROM ?? 'Starpod <hello@starpod.dev>')
    : fakeMailer,
  storage: env.BLOB_READ_WRITE_TOKEN ? blobStorage(env.BLOB_READ_WRITE_TOKEN) : fakeStorage
};

/**
 * Dev controls for the fakes in use, for the /api/dev routes and e2e tests.
 * Each is absent when the real system runs.
 */
export const fakeControls = {
  verifyDomain: vercel ? undefined : verifyFakeDomain,
  checkoutSession: env.STRIPE_SECRET_KEY ? undefined : fakeCheckoutSession
};
