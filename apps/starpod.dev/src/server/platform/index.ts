import { appleDirectory } from './apple-directory';
import { dohDns } from './doh-dns';
import { fakeBilling, fakeRevoked, payFakeCheckout } from './fake/billing';
import { fakeDirectory } from './fake/directory';
import { addFakeTxtRecord, fakeDns, fakeHosting, verifyFakeDomain } from './fake/hosting';
import { fakeMailer, fakeSignInLink } from './fake/mailer';
import { fakeStorage } from './fake/storage';
import { onFirstCall } from './on-first-call';
import { assertProductionEnv } from './production-env';
import type { Billing, Platform } from './types';

// The one place that decides real or fake: each system is real when its key
// is set. Nothing else reads these variables.
const env = process.env;
assertProductionEnv(env);

/** The dashboard's own origin: the only page allowed to restyle a preview. */
export const DASHBOARD_ORIGIN = new URL(env.BETTER_AUTH_URL ?? 'https://starpod.studio').origin;

/** Where shows live: `<slug>.<SITES_DOMAIN>`. */
export const SITES_DOMAIN = env.SITES_DOMAIN ?? 'starpod.studio';

const { VERCEL_TOKEN: vercel, POLAR_ACCESS_TOKEN: polar, RESEND_API_KEY: resend, BLOB_READ_WRITE_TOKEN: blob } = env;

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
  openSubscriptions: async () => [],
  setFreeDays: async () => {
    throw new Error('Billing is not set up.');
  },
  checkoutState: async () => {
    throw new Error('Billing is not set up.');
  },
  boughtWith: async () => {
    throw new Error('Billing is not set up.');
  },
  readSubscriptions: async () => {
    throw new Error('Billing is not set up.');
  },
  revokeSubscription: async () => {
    throw new Error('Billing is not set up.');
  }
};

export const platform: Platform = {
  hosting: vercel
    ? onFirstCall(async () => {
        const [{ Vercel }, { vercelHosting }] = await Promise.all([import('@vercel/sdk'), import('./vercel-hosting')]);
        return vercelHosting(new Vercel({ bearerToken: vercel }), env.VERCEL_TEAM_ID, SITES_DOMAIN, vercel);
      })
    : fakeHosting(env.FAKE_SITE_URL ?? 'https://whiskey.fm'),
  // Real DNS only makes sense for domains the real host knows about.
  dns: vercel ? dohDns : fakeDns,
  billing: polar
    ? onFirstCall(async () =>
        (await import('./polar-billing')).polarBilling({
          accessToken: polar,
          webhookSecret: env.POLAR_WEBHOOK_SECRET ?? '',
          // Real money only when asked for by name.
          environment: env.POLAR_ENVIRONMENT === 'production' ? 'production' : 'sandbox'
        })
      )
    : vercel
      ? noBilling
      : fakeBilling,
  mailer: resend
    ? onFirstCall(async () =>
        (await import('./resend-mailer')).resendMailer(resend, env.MAIL_FROM ?? 'Starpod <signin@mail.starpod.studio>')
      )
    : fakeMailer,
  storage: blob ? onFirstCall(async () => (await import('./blob-storage')).blobStorage(blob)) : fakeStorage,
  // Apple needs no key, so it goes with the host: tests and local dev leave it alone.
  directory: vercel ? appleDirectory : fakeDirectory
};

/**
 * Dev controls for the fakes, for the /api/dev routes and e2e tests. Only
 * while hosting and billing are both fake: a fake checkout with real hosting
 * would publish real sites unpaid, and a fake domain page with real billing
 * would grant plans Polar never sold.
 */
const allFake = !vercel && !polar;
export const fakeControls = {
  /** The link in the email that was never sent, to show on the page instead. */
  signInLink: allFake && !resend ? fakeSignInLink : undefined,
  verifyDomain: allFake ? verifyFakeDomain : undefined,
  addTxtRecord: allFake ? addFakeTxtRecord : undefined,
  payCheckout: allFake ? payFakeCheckout : undefined,
  revokedSubscriptions: allFake ? fakeRevoked : undefined,
  /** Runs the hourly expiry pass as if every unclaimed site were already due. */
  expireUnclaimedSites: allFake
    ? async () => {
        const { expireUnclaimedSites } = await import('../expire-unclaimed-sites');
        const { UNCLAIMED_SITE_DAYS } = await import('../limits');
        return expireUnclaimedSites(Date.now() + UNCLAIMED_SITE_DAYS * 24 * 60 * 60 * 1000 + 1000);
      }
    : undefined
};
