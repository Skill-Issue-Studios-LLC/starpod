// What a staging run needs, checked before anything starts. Shared by
// scripts/staging.ts (which prints the checklist) and the specs (which read
// the values through `staging`).
import { spawnSync } from 'node:child_process';

type Requirement = {
  name: string;
  /** Where to get it, printed when it is missing or wrong. */
  hint: string;
  /** Why a present value is refused, or null when it is fine. */
  refuse?: (value: string, env: NodeJS.ProcessEnv) => string | null;
};

export const REQUIRED: Requirement[] = [
  {
    name: 'POLAR_ACCESS_TOKEN',
    hint: 'sandbox.polar.sh → your sandbox organization → Settings → Developers → New token (a production token does not work in the sandbox)'
  },
  {
    name: 'RESEND_API_KEY',
    hint: 'resend.com → API Keys → Create, with Full access (the suite reads sent emails back)'
  },
  {
    name: 'MAIL_FROM',
    hint: 'A sender on a domain verified in Resend, e.g. "Starpod Staging <signin@staging.example.com>"'
  },
  {
    name: 'VERCEL_TOKEN',
    hint: 'vercel.com → Account Settings → Tokens, scoped to the staging team only'
  },
  {
    name: 'VERCEL_TEAM_ID',
    hint: 'The staging team: Team Settings → General → Team ID (team_…)'
  },
  {
    name: 'STAGING_DOMAIN',
    hint: 'A domain on the staging team using Vercel DNS (nameservers ns1/ns2.vercel-dns.com)'
  },
  {
    name: 'SITES_DOMAIN',
    hint: 'Where shows live, under STAGING_DOMAIN, e.g. sites.<STAGING_DOMAIN>',
    refuse: (value, env) =>
      env.STAGING_DOMAIN && !value.endsWith(`.${env.STAGING_DOMAIN}`)
        ? 'must be a subdomain of STAGING_DOMAIN, so the staging team can serve it'
        : null
  },
  {
    name: 'BLOB_READ_WRITE_TOKEN',
    hint: 'Staging team: create a Blob store, connect it to the starpod-studio-staging project (Development), then vercel env pull (vercel_blob_rw_…)'
  },
  {
    name: 'TURSO_DATABASE_URL',
    hint: 'turso db create starpod-studio-staging; turso db show starpod-studio-staging --url (libsql://…)',
    // libSQL sends the token over plain HTTP when the URL says tls=0. A URL
    // this can't parse can't be checked, so it's refused too.
    refuse: (value) =>
      !value.startsWith('libsql://')
        ? 'must be a remote libsql:// URL'
        : !URL.canParse(value)
          ? 'must be a URL that parses'
          : // Every value: libSQL reads the last tls= given, URL.get the first.
            new URL(value).searchParams.getAll('tls').some((tls) => tls !== '1')
            ? 'must keep TLS on (no tls= other than 1)'
            : null
  },
  {
    name: 'TURSO_AUTH_TOKEN',
    hint: 'turso db tokens create starpod-studio-staging'
  }
];

export type Check = { label: string; ok: boolean; hint: string };

/**
 * What the Polar CLI is given: its own settings and what a process needs to
 * run, not the suite's other credentials. Always Polar's sandbox.
 */
export function polarCliEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const kept = Object.entries(env).filter(
    ([name]) => name.startsWith('POLAR_') || ['PATH', 'HOME', 'TMPDIR', 'LANG'].includes(name)
  );
  return { ...Object.fromEntries(kept), POLAR_ENVIRONMENT: 'sandbox' };
}

/**
 * Every prerequisite, each passing or not, in the order to fix them. With
 * `only`, just those settings, by the same rules: what a sweep reads.
 */
export function checkPrerequisites(env: NodeJS.ProcessEnv, only?: readonly string[]): Check[] {
  const required = only ? REQUIRED.filter(({ name }) => only.includes(name)) : REQUIRED;
  const checks: Check[] = required.map(({ name, hint, refuse }) => {
    const value = env[name];
    if (!value) return { label: `${name} (not set)`, ok: false, hint };
    const problem = refuse?.(value, env);
    return problem
      ? { label: `${name} (${problem})`, ok: false, hint }
      : { label: name, ok: true, hint };
  });
  if (only) return checks;
  const polar = spawnSync('polar', ['--version'], { encoding: 'utf8', env: polarCliEnv(env) });
  checks.push({
    label: 'Polar CLI on PATH (forwards webhooks to the app)',
    ok: polar.status === 0,
    hint: 'npm install -g @polar-sh/cli. No login needed: the suite passes POLAR_ACCESS_TOKEN.'
  });
  return checks;
}

/** The staging values the specs use; read once the runner has checked them. */
export const staging = {
  get runId() {
    const id = process.env.STAGING_RUN_ID;
    if (!id) throw new Error('Run the staging suite with `pnpm test:staging`, which sets STAGING_RUN_ID.');
    return id;
  },
  get feedUrl() {
    return process.env.STAGING_FEED_URL || 'https://rss.flightcast.com/w7bqgc792i30fd43a32uawx0.xml';
  },
  env(name: string): string {
    const value = process.env[name];
    if (!value) throw new Error(`${name} is not set`);
    return value;
  }
};
