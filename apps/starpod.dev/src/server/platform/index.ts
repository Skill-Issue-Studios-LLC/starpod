import { dohDns } from './doh-dns';
import { fakeBilling, fakeCheckoutSession, fakeRevoked } from './fake/billing';
import { fakeDns, fakeHosting, verifyFakeDomain } from './fake/hosting';
import { fakeMailer } from './fake/mailer';
import { fakeStorage } from './fake/storage';
import { assertProductionEnv } from './production-env';
import type { Billing, Platform } from './types';

// The one place that decides real or fake: each system is real when its key
// is set. Nothing else reads these variables.
const env = process.env;
assertProductionEnv(env);

/** The dashboard's own origin: the only page allowed to restyle a preview. */
export const DASHBOARD_ORIGIN = new URL(env.BETTER_AUTH_URL ?? 'https://starpod.dev').origin;

/** Where shows live: `<slug>.<SITES_DOMAIN>`. */
export const SITES_DOMAIN = env.SITES_DOMAIN ?? 'starpod.dev';

const { VERCEL_TOKEN: vercel, POLAR_ACCESS_TOKEN: polar, RESEND_API_KEY: resend, BLOB_READ_WRITE_TOKEN: blob } = env;

/**
 * A real system whose SDK loads on its first call. A cold start then skips
 * the SDKs a request does not use: Vercel's alone takes half a second to
 * load, and the sign-in page and the app's redirect use none of them.
 */
function onFirstCall<T extends object>(load: () => Promise<T>): T {
  let loading: Promise<T> | undefined;
  return new Proxy({} as T, {
    get: (_, method) =>
      // Not a thenable: awaiting the system itself must not call `then`.
      method === 'then'
        ? undefined
        : async (...args: unknown[]) => {
            const system = (await (loading ??= load())) as Record<PropertyKey, (...args: unknown[]) => unknown>;
            return system[method](...args);
          }
  });
}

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
    ? onFirstCall(async () => {
        const [{ Vercel }, { vercelHosting }] = await Promise.all([import('@vercel/sdk'), import('./vercel-hosting')]);
        return vercelHosting(new Vercel({ bearerToken: vercel }), env.VERCEL_TEAM_ID, SITES_DOMAIN);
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
        (await import('./resend-mailer')).resendMailer(resend, env.MAIL_FROM ?? 'Starpod <signin@mail.starpod.dev>')
      )
    : fakeMailer,
  storage: blob ? onFirstCall(async () => (await import('./blob-storage')).blobStorage(blob)) : fakeStorage
};

/**
 * Dev controls for the fakes, for the /api/dev routes and e2e tests. Only
 * while hosting and billing are both fake: a fake checkout with real hosting
 * would publish real sites unpaid, and a fake domain page with real billing
 * would grant plans Polar never sold.
 */
const allFake = !vercel && !polar;
export const fakeControls = {
  verifyDomain: allFake ? verifyFakeDomain : undefined,
  checkoutSession: allFake ? fakeCheckoutSession : undefined,
  revokedSubscriptions: allFake ? fakeRevoked : undefined
};
