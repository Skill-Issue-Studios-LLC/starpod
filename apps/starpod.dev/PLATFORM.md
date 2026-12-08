# Hosted Starpod: design

Goal: a podcaster signs in with an email link, pastes their RSS feed, gets a
Starpod site at `<slug>.starpod.dev` with their settings filled in from the
feed, edits a handful of settings beside a live preview, and connects a
domain they own or buys one at Vercel's price. Standard is $19 a month.

## Shape

Starpod builds one static site per show from a feed and a config, so each
show is **its own Vercel project, deployed from uploaded files** (no Git
link: Vercel caps a repository at 150 connected projects). Vercel builds the
upload itself, so there is no build worker of ours.

```
starpod.dev (this app, Astro on Vercel)
  landing page            static
  /sign-in, /app/**       on demand; Better Auth sessions
  /api/auth/**            Better Auth
  /api/stripe/webhook     subscription + domain payments
  /api/cron/feeds         hourly: rebuild shows whose feed changed
        │
        │ Platform (one interface, real or fake by env)
        ▼
  Hosting   @vercel/sdk: project per show, createDeployment(files), domains
  Registrar Vercel Registrar API: search price, buy, order status
  Billing   Stripe Checkout + webhooks
  Mailer    Resend (sign-in links)
  Storage   Vercel Blob (host photos)
```

Vercel for Platforms has no auth for our customers ("Sign in with Vercel"
needs a Vercel account), so auth is **Better Auth** with magic links, on the
same libSQL/Turso database through Drizzle.

## Data

`ShowSettings` is the one editable document. Everything the hosted site
needs is derived from it by a pure function,
`siteFiles({ url }, settings, photos) → SiteFile[]`, where `url` is the
site's live domain or `https://<slug>.<SITES_DOMAIN>` and `photos` maps
each host's `img` to its bytes. Hosted sites are feed-only: Starpod runs
with `database: false`, people come from `podcast:person`, and nothing per
site is stored beyond the show row and its uploaded photos.

```ts
type Hue = number & { __brand: 'Hue' }          // 0–360, OKLCH hue
type Theme = { accent: Hue; mode: 'light' | 'dark' | 'system' }

type ShowSettings = StarpodConfig & {            // blurb, description, hosts,
  theme: Theme                                   // platforms, rssFeed, links
  analytics: boolean                             // Vercel Web Analytics
  indexable: boolean                             // false → noindex
}

type Show = {
  id; ownerId; slug                              // slug.starpod.dev
  feed: FeedSnapshot                             // title, artwork, fingerprint
  draft: ShowSettings                            // autosaved
  published: ShowSettings | null
  projectId: string | null                       // Vercel project
  plan: Plan
}

type Plan =
  | { state: 'trial' }                           // can preview, not go live
  | { state: 'active'; stripeSubscriptionId }
  | { state: 'past_due'; stripeSubscriptionId }
  | { state: 'canceled' }

type Deployment =
  | { state: 'building'; id; target: 'preview' | 'production'; startedAt }  // ISO
  | { state: 'ready'; id; target; url }
  | { state: 'error'; id; target; message }

type Domain =                                    // keyed by name
  | { source: 'own'; state: 'awaiting_dns'; records: DnsRecord[] }
  | { source: 'own'; state: 'live' }
  | { source: 'purchase'; state: 'checkout'; quote: Usd; stripeSessionId }
  | { source: 'purchase'; state: 'registering'; orderId; paymentId }  // refundable
  | { source: 'purchase'; state: 'live'; renewsAt }
  | { source: 'purchase'; state: 'failed'; reason }   // payment refunded
```

Transitions live in one module per machine (`plan.ts`, `domain.ts`,
`deployment.ts`); routes and webhooks call them and never set states by hand.

## Rules

- **Boundaries.** Feeds, webhooks, form posts and Vercel/Stripe responses are
  parsed with valibot where they arrive. Inside, types are trusted.
- **Money before purchase.** A domain is bought only after Stripe confirms
  payment, with `expectedPrice` set to the quoted price; a price mismatch
  refunds and marks the domain `failed`. The registrant is the customer.
- **Domains.** One per show. An apex gets its `www` twin, which redirects
  to it. A domain connects and is checked on any plan, but the site is
  published to it only while `canGoLive`: going live redeploys production,
  and starting Standard publishes through `siteUrl`, which picks the live
  domain. Every change goes through `nextDomain` and is saved with
  `moveDomain` (compare-and-set), so polling tabs and repeated webhooks
  apply each transition, and its deploy or refund, once. A payment that
  finds no purchase waiting is refunded.
- **Idempotent deploys.** `siteFiles` is pure, so the cron and the Publish
  button both call the same `deploy(show, target)`; a rebuild with an
  unchanged feed and settings is skipped.
- **Fakes are first-class.** With no `VERCEL_TOKEN`/`STRIPE_SECRET_KEY`/
  `RESEND_API_KEY`/`BLOB_READ_WRITE_TOKEN`, the fake of that system runs
  (chosen only in `src/server/platform/index.ts`): deployments resolve
  after 4s, DNS verifies on `POST /api/dev/domains/<name>/verify`,
  checkout pays at once through `/api/dev/checkout/<id>` and emits the
  same `BillingEvent` the Stripe webhook does, sign-in links print to the
  console and land in `.data/mail.json`. The e2e suite runs on the fakes.
  Domain purchases are real only with `REGISTRAR_PURCHASES=live` as well
  as `VERCEL_TOKEN`; without it, search is real and the fake takes the
  order at the quoted price.

## Settings page

Grouped by what a listener sees, one page, with a live preview of the real
site on the right (desktop and phone):

| Section | Fields | Beyond the competitors |
| --- | --- | --- |
| Show | blurb, description | filled from the feed; "from your feed" with reset |
| Look | accent, light/dark/system | swatches sampled from the artwork; applied to the preview instantly; contrast checked |
| Listen | Apple, Spotify, YouTube, Overcast, Pocket Casts | Apple found from the feed; Overcast derived from Apple |
| People | hosts: name, bio, photo, links | filled from `podcast:person`; drag to reorder |
| Navigation | extra links | icon picked from the URL |
| Domain | connect your own / buy one | records worked out for apex or subdomain, checked every few seconds, plain-language status |
| Search & sharing | share card preview, indexable, analytics | the actual card a link unfurls to |

Edits autosave to the draft. One bar says what changed and publishes it;
deploy progress shows in the bar.

## Staging

`pnpm test:staging` runs `e2e-staging/` against the real services in their
test modes, one flow at a time. It loads `.env.staging` (copy
`.env.staging.example`; every variable says where to get it), prints a
checklist and starts nothing if a variable or the Stripe CLI is missing,
then runs `stripe listen` forwarding to the app and the app's dev server on
`STAGING_PORT` (4335).

| System | In staging | Specs |
| --- | --- | --- |
| Mailer | Resend, to `delivered+stg-…@resend.dev`; the link is read back through Resend's API | every spec signs in |
| Hosting | Vercel, a staging team: real projects and builds, fetched and checked | preview, go-live, domain |
| Billing | Stripe test mode: hosted Checkout with 4242 4242 4242 4242, webhooks through `stripe listen`, a test clock for renewal | go-live, lifecycle |
| DNS | Vercel DNS on `STAGING_DOMAIN`; the spec makes the record through the API | domain |
| Registrar | search real; buying **fake** (the runner strips `REGISTRAR_PURCHASES`) | registrar |
| Storage, database | a staging Blob store and Turso database | go-live, all |

Prerequisites: the Stripe CLI (`brew install stripe/stripe-cli/stripe`; no
login, the runner passes the key), a Vercel team with a domain on Vercel
DNS, a Resend domain and full-access key, a Blob store and a Turso
database. Everything a run creates is tagged `stg-<run id>-`; each spec
deletes its own, the global teardown sweeps the run, and
`pnpm staging:clean` removes leftovers older than a day.

Cost: Stripe test mode is free. Each run makes about seven Vercel builds
(build minutes on the staging team's plan). Resend's free tier covers the
handful of emails. Registrar search is free, and purchases are off.
