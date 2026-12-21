import { Vercel } from '@vercel/sdk';

import { blobStorage } from './blob-storage';
import { dohDns } from './doh-dns';
import { fakeBilling, fakeCheckoutSession, fakeRevoked } from './fake/billing';
import { fakeDns, fakeHosting, verifyFakeDomain } from './fake/hosting';
import { fakeMailer } from './fake/mailer';
import { fakeStorage } from './fake/storage';
import { polarBilling } from './polar-billing';
import { assertProductionEnv } from './production-env';
import { resendMailer } from './resend-mailer';
import type { Billing, Platform } from './types';
import { vercelHosting } from './vercel-hosting';

// The one place that decides real or fake: each system is real when its key
// is set. Nothing else reads these variables.
const env = process.env;
assertProductionEnv(env);

/** The dashboard's own origin: the only page allowed to restyle a preview. */
export const DASHBOARD_ORIGIN = new URL(env.BETTER_AUTH_URL ?? 'https://starpod.dev').origin;

/** Where shows live: `<slug>.<SITES_DOMAIN>`. */
export const SITES_DOMAIN = env.SITES_DOMAIN ?? 'starpod.dev';

const vercel = env.VERCEL_TOKEN ? new Vercel({ bearerToken: env.VERCEL_TOKEN }) : null;

/**
 * Billing with real hosting and no Polar key: nothing sells or grants a
 * plan, since the fake's unsigned payments would publish real sites unpaid.
 */
const noBilling: Billing = {
  checkoutSubscription: async () => {
    throw new Error('Billing is not set up: set POLAR_ACCESS_TOKEN (sandbox is fine) to sell Standard.');
  },
  parseWebhook: async () => {
    throw new Error('Billing is not set up.');
  },
  portalUrl: async () => {
    throw new Error('Billing is not set up.');
  },
  revokeSubscription: async () => {
    throw new Error('Billing is not set up.');
  }
};

export const platform: Platform = {
  hosting: vercel
    ? vercelHosting(vercel, env.VERCEL_TEAM_ID, SITES_DOMAIN)
    : fakeHosting(env.FAKE_SITE_URL ?? 'https://whiskey.fm'),
  // Real DNS only makes sense for domains the real host knows about.
  dns: vercel ? dohDns : fakeDns,
  billing: env.POLAR_ACCESS_TOKEN
    ? polarBilling({
        accessToken: env.POLAR_ACCESS_TOKEN,
        webhookSecret: env.POLAR_WEBHOOK_SECRET ?? '',
        // Real money only when asked for by name.
        environment: env.POLAR_ENVIRONMENT === 'production' ? 'production' : 'sandbox'
      })
    : vercel
      ? noBilling
      : fakeBilling,
  mailer: env.RESEND_API_KEY
    ? resendMailer(env.RESEND_API_KEY, env.MAIL_FROM ?? 'Starpod <signin@mail.starpod.dev>')
    : fakeMailer,
  storage: env.BLOB_READ_WRITE_TOKEN ? blobStorage(env.BLOB_READ_WRITE_TOKEN) : fakeStorage
};

/**
 * Dev controls for the fakes, for the /api/dev routes and e2e tests. Only
 * while hosting and billing are both fake: a fake checkout with real hosting
 * would publish real sites unpaid, and a fake domain page with real billing
 * would grant plans Polar never sold.
 */
const allFake = !vercel && !env.POLAR_ACCESS_TOKEN;
export const fakeControls = {
  verifyDomain: allFake ? verifyFakeDomain : undefined,
  checkoutSession: allFake ? fakeCheckoutSession : undefined,
  revokedSubscriptions: allFake ? fakeRevoked : undefined
};
