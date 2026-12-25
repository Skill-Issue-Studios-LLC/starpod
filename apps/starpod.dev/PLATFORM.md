# Hosted Starpod: design

Goal: a podcaster signs in with an email link, pastes their RSS feed, gets a
Starpod site at `<slug>.starpod.dev` with their settings filled in from the
feed, edits a handful of settings beside a live preview, and connects a
domain they own. Standard is $19 a month and includes no domain: shows buy
and renew theirs at any registrar, and we never sell one.

## Shape

Starpod builds one static site per show from a feed and a config, so each
show is **its own Vercel project, deployed from uploaded files** (no Git
link: Vercel caps a repository at 150 connected projects). Vercel builds the
upload itself, so there is no build worker of ours.

```
starpod.dev (this app, Astro on Vercel)
  landing page            static
  /sign-in, /app/**       on demand; Better Auth sessions
  /claim/<token>          on demand, public: a trial show's claim link
  /api/auth/**            Better Auth
  /api/billing/webhook    Polar subscription events
  /api/cron/feeds         hourly: finish deleting shows, rebuild shows whose feed changed, reconcile domains
        │
        │ Platform (one interface, real or fake by env)
        ▼
  Hosting   @vercel/sdk: project per show, createDeployment(files), domains
  Billing   Polar (merchant of record): checkout, webhooks, portal
  Mailer    Resend (sign-in links, a site whose rebuilds keep failing)
  Storage   Vercel Blob (people's photos, sponsors' logos)
```

The Vercel team (`VERCEL_TEAM_ID`) is Studio's alone. Studio finds a show's
project by its name, `starpod-<slug>`, and the hourly pass removes any
domain on it that Studio has no record of, so a project of another workload
in the same team could be adopted and stripped of its domains.

Vercel for Platforms has no auth for our customers ("Sign in with Vercel"
needs a Vercel account), so auth is **Better Auth** with magic links, on the
same libSQL/Turso database through Drizzle. A production deploy applies
`drizzle/` migrations before it builds (`build:vercel`), and a failed one
stops the deploy. The version still live runs on the new schema meanwhile, so
a migration only adds; drop a column a release after the code stops using it.

## Data

`ShowSettings` is the one editable document. Everything the hosted site
needs is derived from it by a pure function,
`siteFiles({ url, dashboard }, settings, episodes) → SiteFile[]`, where
`url` is the site's live domain or `https://<slug>.<SITES_DOMAIN>`; people's
photos are Blob URLs the site links to. Hosted sites are feed-only: Starpod runs
with `database: false`, people come from `podcast:person`, and nothing per
site is stored beyond the show row and its uploaded photos.

```ts
type Hue = number & { __brand: 'Hue' }          // 0–360, OKLCH hue
type Theme = { accent: Hue; mode: 'light' | 'dark' | 'system' }

type ShowSettings = StarpodConfig & {            // blurb, description, hosts,
  theme: Theme                                   // platforms, rssFeed, links
  analytics: boolean                             // Vercel Web Analytics
}

type Show = {
  id; ownerId; slug                              // slug.starpod.dev
  feed: FeedSnapshot                             // title, artwork, fingerprint
  draft: ShowSettings                            // autosaved
  published: ShowSettings | null                 // set only by publishIfNewer
  publication: { seq; build; siteUrl; told? } | null // the build `published` came from; told: that builds fail since
  projectId: string | null                       // Vercel project
  plan: Plan
  claimToken: string | null                      // the claim link's secret, while one is out
}                                                // a deleted show's row (deleting_at) reads as no show at all

type Plan =                                      // ended?: earlier subscriptions, never to return
                                                 // seen? (not on a trial): when Polar changed each of the others, as saved
  | { state: 'trial' }                           // can preview, not go live
  | { state: 'active'; subscriptionId; ended? }
  | { state: 'past_due'; subscriptionId; ended? }  // still live while Polar retries
  | { state: 'paused'; subscriptionId; ended? }    // offline until the same subscription resumes
  | { state: 'canceled'; subscriptionId; ended? }  // that subscription never returns

type Deployment =
  | { state: 'building'; id; target: 'preview' | 'production'; startedAt; publishes? }
  | { state: 'ready'; id; target; url; publishes? }  // publishes: production's seq, settings, siteUrl, fingerprint
  | { state: 'error'; id; target; message }

type Domain =                                    // keyed by name; one the show owns
  | { state: 'awaiting_dns'; records: DnsRecord[]; attaching?: true; kept?: true }
      // attaching: not on the host yet; kept: was live, checked again after its binding was put back
  | { state: 'live' }
```

Transitions live in one module per machine (`plan.ts`, `domain.ts`,
`deployment.ts`); routes and webhooks call them and never set states by hand.
A change to a show is saved with `updateShow`, which writes only the fields
it names, so a slow deploy cannot undo a plan billing saved meanwhile.

## Rules

- **Boundaries.** Feeds, webhooks, form posts and Vercel/Polar responses are
  parsed with valibot where they arrive. Inside, types are trusted.
- **Domains.** Bring your own, one per show (a unique index on
  `domain.show_id`), recorded before it is attached to the host. An apex gets its `www` twin, which redirects
  to it. A domain connects and is checked before the show subscribes (not
  once a site's plan has ended), but the site is published to it only while
  `canGoLive`: going live rebuilds the published settings,
  and starting Standard publishes through `siteUrl`, which picks the live
  domain. Connect, refresh and remove take turns under the show's domain
  lock (`withDomainLock`, leased like the submit lock and renewed before each
  call to Vercel), because Vercel has no identity for a domain binding that
  a check of the row could fence. Writes to the row land only while the
  lock is held, and what a holder that stalled past its lease does at Vercel
  anyway, the hourly `reconcileDomains` takes back: it removes every domain
  on a show's project that Studio has no record of. A connect that stops
  before Vercel has the domain leaves it `attaching`, and connecting it
  again finishes the job. A domain that has not verified a week after it
  was connected (`UNVERIFIED_MS`) is released by that hourly pass, so
  nobody holds a name they can't point here. A lapsed site's pending domain isn't verified
  until the plan may go live again, but a `kept` one (live before, and its
  binding put back) is: it stays the site's address while it is checked
  again. An apex goes live only once its `www` twin verifies too.
  Every change goes through `nextDomain` and is saved with `moveDomain`
  (compare-and-set, scoped to the show), so polling tabs apply each
  transition, and its deploy, once.
- **Billing.** Skill Issue Studios LLC sells Standard through Polar, the
  merchant of record, so Polar collects and files sales tax and VAT.
  Checkout carries `showId` and the buying owner's `ownerId` in its
  metadata, which Polar copies onto the subscription. An event changes the
  plan only while that owner holds the show: `changePlan` takes the owner
  in its write, and an event reads only that owner's subscriptions from
  Polar. A former owner's checkout that completes after a claim grants
  nothing; `handleBillingEvent` logs it and revokes that subscription at
  Polar at once, so it never renews (the first payment has been taken by
  then, and is refunded by hand in Polar: the log names it). Polar can't undo
  a revocation, so it looks at the owner once more under the show's domain
  lock, which a claim needs too: a show handed back to its buyer meanwhile
  keeps the subscription. A former
  owner's events may only end what the plan already has: on a trial, it
  only records which ended, so a late event can't make one the plan. One
  that Polar read with the current owner's own subscription as the show's
  (`boughtBy`) still applies, under that owner, so their plan survives.
  A subscription with no `ownerId` (from before it was recorded) counts
  as the show's creator's (`show.created_by`, which a claim fills in if it
  was empty), since it was opened before any show could change hands.
  Manage billing opens Polar's portal only when the subscription's
  customer has the owner's sign-in email, since the portal shows all of
  that customer's billing. `ownerId` isn't enough: Polar puts a checkout on
  any existing customer whose email is typed there, without verifying it.
  Someone who paid with another email is told to use the portal link in
  Polar's emails. `subscription.active` (start, or a late payment recovered)
  makes the plan active, `subscription.past_due` makes it past due, and
  `subscription.revoked` ends it; `subscription.canceled` only schedules
  the end, so the site stays live until the period runs out.
  `subscription.paused` takes the site offline, since Polar bills nothing and
  revokes access until `subscription.resumed` brings it back. The endpoint in
  Polar's dashboard must send all five. Each event has a copy of its
  subscription, and Studio looks the subscription up as well. The lookup can
  lag behind the event, and Polar can send an old event again, so the copy
  with the later `modified_at` decides. That time is saved with the plan
  (`seen`), and a copy older than the saved one changes nothing: of two
  deliveries handled at once, either may be saved last. Polar is told all is
  well even then, so no event uses up its tries for being early or late. A
  pause counts even if Studio never heard the subscription start, so the show
  can't be bought again or deleted meanwhile. Nor can it when another subscription, which
  still paid, ends: with none left that pays, the newest paused one is the
  plan's. The webhook
  answers once the plan is saved and brings the site in line afterward
  (`waitUntil`, within the function's 300 seconds, set in
  `astro.config.mjs`), since Polar gives up on an answer after 10 seconds and
  turns the endpoint off after 10 events in a row fail, each of them 10 times.
  Only a bad signature gets a 400; anything else that fails is logged and gets
  a 503, unless the hourly pass does it over (a deleted show's subscription to
  revoke). Polar tries either again, 10 times in all. Once the plan
  has ended, `takeOffline` sends production a page saying the site is
  offline, after the billing event and again in the hourly pass until
  Vercel reports production serves it. The published settings and domains
  stay, and once the plan may go live again, a site whose production serves
  anything but its published build is rebuilt. A
  build is made from the show's feed, so a site whose feed is down comes back
  on the first hourly pass that can read it.
  Both ask Vercel what production serves (`productionDeployment`), since a
  stalled request can land after a later one and Studio's records can't
  tell. The offline page is recorded as pending before it is sent, and tagged
  like a build, so if Vercel's answer is lost, the hourly pass still finds
  the page and knows the site is offline. Polar is
  sandbox unless `POLAR_ENVIRONMENT=production`, and that setting also
  picks the Standard product: both IDs are in `polar-billing.ts`, since
  they aren't secret and each belongs to one environment. The app is pinned to
  Polar's API version 2026-10 through the SDK's `@polar-sh/sdk/2026-10`
  import, and the webhook endpoint in Polar's dashboard must be set to the
  same version, or the payloads won't match what `validateEvent` parses.
  Moving versions means changing every import and the endpoint together. Merchants of record do not
  sell other companies' services, so we never sell domains, and custom
  work is invoiced outside the app.
- **Publishing.** `siteFiles` is pure, and the cron, domains and the
  Publish button all call `deploy`. Each Publish takes the show's next
  build number; a rebuild (new episode or address) carries the number of
  the published settings it rebuilds, and gives way to newer settings.
  Production builds are checked and recorded under the show's submit
  lock, and recorded as pending before Vercel hears of them, so that check
  sees every Publish that may have gone out first; a pending build that is
  never recorded counts as failed after ten minutes. A
  production build publishes only once it is ready, through
  `publishIfNewer`, one conditional write that never replaces a higher
  number. The hourly cron settles builds no tab watched, then rebuilds a
  show whose published feed or address changed since its published build;
  a build that fails is retried on the next pass, then after 2, 4, 8 and 16
  hours and once a day (`rebuilds.ts`), but a newer episode or address is
  always tried on the next pass and starts the waits over, and a site that
  is offline though its plan is active is tried on every pass. Each rebuild's
  record carries on how many failed in a row before it, and after the second
  the owner is emailed, once until a build works, they publish or the site
  goes offline. That they were is noted on the show's publication (`told`),
  which no build's record touches and the next publication replaces. The
  notice carries the publication's number as Resend's idempotency key, so one
  that went out but wasn't noted doesn't arrive twice. It is sent beside the
  pass (`waitUntil`), which doesn't wait for Resend.
- **Old builds.** Studio never deletes a build, except with the show it
  belongs to, when that show's owner deletes the show. A build stores the whole
  site, so storage relies on
  [Vercel's deployment retention](https://vercel.com/docs/deployment-retention).
  By default, on Pro, it deletes builds older than 30 days, but never one with
  a production alias, any of a project's last 10 builds, its last 20 ready
  production builds or its last 20 other ready builds. A shorter policy in the
  team's settings keeps those exceptions. No code needs an older build: a site
  that comes back is rebuilt from its published settings, and the settings and
  claim pages show only the newest ready build. An ended plan's site still
  answers at its old builds' own `*.vercel.app` addresses while Vercel keeps them.
- **Rolling back by hand.** If you roll a show's project back in Vercel,
  promote a build afterward. A rollback
  [turns off the automatic promotion](https://vercel.com/docs/instant-rollback#undo-a-rollback)
  of new production builds, and promoting one turns it on again. Until then
  visitors get none of the builds Studio sends. Each hourly pass rebuilds the
  site again, and if the plan ends, the site stays online, because the offline
  page is a build too.
- **Rolling the app back.** Vercel's rollback restores old code, not old data.
  A version from before paused plans can't read one, and one paused show with a
  site stops its whole hourly pass. A version from before deleting lists
  deleted shows again, and a late checkout starts their plan. So fix forward if
  you can. To roll back past both (past deleting alone, leave out what is about
  pausing):
  1. In Polar, keep subscription pausing off in the customer portal, and
     pause none by hand.
  2. List the paused plans in a table of their own, which the old version
     can't change, and give them a state it knows, which also keeps their
     sites offline. Hand the deleted shows to an account of their own, which
     nobody can sign in to and which never bought anything: nobody sees them
     then, and the old version revokes any late checkout as a former owner's.
     Delete nothing of theirs by hand, nor the account: its shows go with it.
     The mark before their project IDs keeps the old version's hourly pass
     from changing those projects, which may be something else's.
     ```sql
     create table if not exists paused_before_rollback (show_id text primary key, subscription_id text not null);
     insert or replace into paused_before_rollback
     select id, json_extract(plan, '$.subscriptionId') from show where plan_state = 'paused';
     update show set plan_state = 'canceled'
     where plan_state = 'paused' and (id, json_extract(plan, '$.subscriptionId')) in
       (select show_id, subscription_id from paused_before_rollback);
     insert or ignore into user (id, name, email, created_at, updated_at)
     values ('deleted-shows', 'Deleted shows', 'deleted-shows@starpod.invalid', 0, 0);
     update show set owner_id = 'deleted-shows' where deleting_at is not null;
     update show set project_id = 'put-away:' || project_id
     where deleting_at is not null and project_id not like 'put-away:%';
     ```
  3. Roll back at once, soon after an hourly pass, so that the old version's
     first one starts after the last run of step 2. Then run step 2 again, and once more five minutes
     later: the newer version may still be handling a request, for five minutes
     at most, and save another pause or deletion.
  4. While rolled back, a subscription that resumes doesn't bring its site
     back, and its owner is offered a second one. Watch Polar for both, and for
     a new subscription whose show has no row any more: the old version ignores
     it, so revoke and refund it by hand.
  5. After going forward again, take the mark off. The hourly pass then goes on
     with the deletions, and until then it leaves those projects alone. It
     revokes what was still paid for a deleted show, and the log names each
     subscription, to refund by hand.
     ```sql
     update show set project_id = substr(project_id, length('put-away:') + 1)
     where deleting_at is not null and project_id like 'put-away:%';
     ```
     Restore the paused plans. Then have Polar send
     again the last event of each listed subscription that has resumed or ended
     since, and drop the table. A show that has bought another subscription
     isn't restored, but its paused one can still resume and bill: settle with
     its owner which one to end in Polar.
     ```sql
     update show set plan_state = 'paused'
     where plan_state = 'canceled' and (id, json_extract(plan, '$.subscriptionId')) in
       (select show_id, subscription_id from paused_before_rollback);
     ```
- **Deleting a show.** The owner types the show's address in settings.
  `markDeleted`, one conditional write, refuses while the plan is `active`,
  `past_due` or `paused` (it can resume and bill again), so of a deletion and a subscription at once one wins. From then
  on every read but `deletedShows` finds no show, nobody else can take its
  locks, and a write that saves anything of a show's lands only if the show is
  not deleted (`presentShow`), so a request under way puts nothing back.
  `deleteShow` then does four things, none of which waits for another to
  work: it removes the Vercel project, with its builds and domains, once it has
  both locks; the photos and logos; the feed and settings in its row; and any
  subscription the show still has at Polar. The row goes once all four have
  worked. Each works from what is
  still there and takes "already gone" for an answer, so the hourly pass
  (`finishDeletions`) finishes one that failed or crashed. It does so before
  it reads any feed, but waits a minute at most, so that live shows get the
  rest of its five. A deletion still under way then goes on beside them, and
  the one tried longest ago goes first on the next pass.
- **What arrives after a deletion.** The emptied row, and with it the
  address, stays for 25 hours, and the owner is told so. Until then each
  hourly pass deletes the show again, with whatever has arrived since: an
  upload whose request was cut off, or the subscription of a checkout that
  was open. Polar keeps a checkout open for 24 hours and its API can't close
  one. When such a checkout is paid, the webhook revokes the subscription
  like a former owner's, if the buyer is in this database. The hourly pass
  does it if the webhook couldn't: that failure keeps the row for another 25
  hours (`keepDeletedShow`), and the row stays until the revocation has worked.
  A payment made in time can still go through after the row has gone. Then
  only the webhook knows of it, and a failure is Polar's to send again.
  Either way the log names the subscription, to refund by hand.
- **Whose project.** A show's project is found by its name until its ID is
  recorded, so one that is linked to a repository or older than the show is
  not the show's. `ensureProject` refuses to use it, and `deleteProject` to
  delete it even if its ID is recorded. Both also refuse one whose ID isn't
  recorded if its newest deployment isn't marked as Studio's (`studioRef` in
  its `meta`). Placeholders sent before this check have no mark, so a setup that
  stopped halfway back then is refused too: if the project is the show's,
  record its ID in `project_id`. When `deleteProject` refuses, deleting a show changes nothing on
  that project, not even the show's domain, which may serve something else
  there. The photos, logos and settings go, but the show stays hidden with its
  address and its domain taken, and the log says so each hour. A domain's
  record goes only once the project has, so one that a stalled request
  attaches late is still known. Staff settle such a project in Vercel. If only
  the show uses it, delete it, and the next pass does the rest. If something
  else does, take the show's domains off it there, `<slug>.starpod.dev` and any
  that Studio has no record of too. Then rename the project, so that it isn't
  `starpod-<slug>`, and only after that set the show's `project_id` to null:
  Studio then looks for the project by that name, and could delete one it
  finds. Do both between two hourly passes. The next pass frees the domain.
  The address is free once the show's row goes, 25 hours after the deletion
  at the earliest, and later if anything else of the show's is still there.
- **Photos and logos.** Sites link to them in Blob, so they stay until their
  show is deleted. A show can upload 500 (`limits.ts`), counted by listing
  its folders once it is stored; one that can't be counted is kept. An upload is at most 4 MB, because Vercel refuses a request
  over 4.5 MB before Studio sees it.
- **Claim links.** The owner of a trial show can hand it to someone else,
  such as Studio building a site for a show's hosts: from the Plan section
  they create a link, `/claim/<token>`, which shows the latest ready preview
  to anyone who has it. Whoever opens it and signs in becomes the owner,
  through `claimShow`, one conditional write (owner and token change only
  where the token still matches and the plan is still `trial`), so of two
  claims at once one wins, and a show that subscribed meanwhile can't be
  taken. Only a trial show gets a link, since a paid one carries someone's
  subscription: a plan that leaves trial spends the link, and the link's
  page finds only trial shows. The token is 32 random bytes, stored plain so the owner can
  copy the link again; it has no expiry. A new link replaces the old one,
  withdrawing it clears it, and a claim spends it. The claim page sends a
  signed-out visitor to `/sign-in?next=/claim/<token>`; the emailed link
  returns to `next` only if it is a path on this site (`returnPath`).
  Signing in only brings the host back to the claim page: the show changes
  hands when they press Claim this site. Writes on the owner's behalf
  carry the owner they were authorized for and land only while that owner
  holds the show (an owner predicate in the write, read back by affected
  rows): the claim link (issuing it also needs a trial), the draft
  autosave and a preview's record, so a request the former owner sent
  before a claim changes nothing after it. A claim takes the show's domain
  lock (`handOver`), and connecting or removing a domain checks the owner
  once it holds that lock. A domain that was never live is dropped by the
  claim, since its DNS is the former owner's to finish; one that
  is or was live goes with the show. `claimShow` requires that lock and deletes the domain in
  the same transaction, and a claim refused at that point puts the domain
  back on Vercel. The checkout return's Publish
  is kept with the owner who pressed it, and is ignored for anyone else.
- **Limits.** Bots must not run up the Vercel bill, so `limits.ts` holds
  every cap, and only it: an account creates at most 2 shows that are still
  on a trial (claiming one is exempt), and none while 10 it created are deleted
  but still have a row, since each costs every hourly pass work. It builds
  previews of shows that can't go live at most 20 a day for each show and 10
  an hour in all; all accounts together get 200 an hour. Every show builds one preview at a time; one
  building for ten minutes counts as stuck, and the host is asked before a
  build nobody watched holds up the next. A preview whose submission
  failed unclearly stays building too, since the host may have taken it:
  it is looked for under its reservation, and frees the next once found
  settled or stale. One the host refused outright, with a 4xx other than
  408 or 429, is marked `error` at once. Shows that `canGoLive` skip the
  counts, staff (`STAFF_EMAILS`, comma separated) skip everything, and
  production builds are never limited. A refusal is a 429 with
  `Retry-After` and a message that says when to try again. A show and a
  preview are recorded by one write that checks the counts itself
  (`createShowWithin`, `reservePreview`), before anything is built, so
  requests at once can't all pass. They count for the account that asked
  (`show.created_by`, `deployment.counted_for`), whoever owns the show
  since, so a claim neither gives an account a fresh start nor hands a
  host someone else's count.
- **Fakes are first-class.** With no `VERCEL_TOKEN`/`POLAR_ACCESS_TOKEN`/
  `RESEND_API_KEY`/`BLOB_READ_WRITE_TOKEN`, the fake of that system runs
  (chosen only in `src/server/platform/index.ts`): deployments resolve
  after 4s, DNS verifies on `POST /api/dev/domains/<name>/verify`,
  checkout pays at once through `/api/dev/checkout/<id>` and emits the
  same `BillingEvent` the Polar webhook does, sign-in links print to the
  console and land in `.data/mail.json`, other emails in
  `.data/notices.json`. The two dev routes answer only
  while hosting and billing are both fake. The e2e suite runs on the fakes.

## Settings page

Grouped by what a listener sees, one page, with a live preview of the real
site on the right (desktop and phone):

| Section | Fields | Beyond the competitors |
| --- | --- | --- |
| Show | blurb, description | filled from the feed; "from your feed" with reset |
| Look | accent, light/dark/system | swatches sampled from the artwork; applied to the preview instantly; contrast checked |
| Listen | Apple, Spotify, YouTube, Overcast, Pocket Casts | Apple found from the feed; Overcast derived from Apple |
| People | a page per person: name, bio, photo, links, hosting run, the episodes they hosted and guested on | filled from `podcast:person`; current hosts reorder; only exceptions to a hosting run are stored |
| Sponsors | a page per sponsor: name, link, logo, the episodes it presents | logo must be a square SVG, or PNG, as Starpod requires |
| Navigation | extra links | icon picked from the URL |
| Domain | connect your own | records worked out for apex or subdomain, checked every few seconds, plain-language status |
| Plan | Standard status, Manage billing | Polar's portal for card, receipts and canceling; a past-due notice that says what to do |
| Search & sharing | share card preview, analytics | the actual card a link unfurls to |

Edits autosave to the draft. One bar says what changed and publishes it;
deploy progress shows in the bar.

## Staging

`pnpm test:staging` runs `e2e-staging/` against the real services in their
test modes, one flow at a time. It loads `.env.staging` (copy
`.env.staging.example`; every variable says where to get it), prints a
checklist and starts nothing if a variable or the Polar CLI is missing,
then runs `polar webhook listen` forwarding to the app and the app's dev server on
`STAGING_PORT` (4335).

| System | In staging | Specs |
| --- | --- | --- |
| Mailer | Resend, to `delivered+stg-…@resend.dev`; the link is read back through Resend's API | every spec signs in |
| Hosting | Vercel, a staging team: real projects and builds, fetched and checked | show |
| Billing | Polar's sandbox: its checkout with 4242 4242 4242 4242, webhooks through `polar webhook listen`, the customer portal, a revoke ending the plan, a former owner's late payment revoked, no portal for another customer's subscription. The sandbox cannot fast-forward a renewal, so past due is unit-tested with signed payloads | show |
| DNS | Vercel DNS on `STAGING_DOMAIN`; the spec makes the record through the API | show |
| Storage, database | a staging Blob store and Turso database | show, all |

Prerequisites: the Polar CLI (`npm install -g @polar-sh/cli`; no login,
the runner passes the token), a token for Skill Issue Studios' Polar
sandbox organization, a Vercel team with a domain on Vercel
DNS, a Resend domain and full-access key, a Blob store and a Turso
database. Everything a run creates is tagged `stg-<run id>-`; each spec
deletes its own, the global teardown sweeps the run, and
`pnpm staging:clean` removes leftovers older than a day. The `stg-`
namespace is the suite's alone: in the staging team, zone, Polar
organization, Blob store and database, nothing else may use a name that
starts with it, or a Vercel project name that starts with `starpod-stg-`,
because the sweep deletes anything there that's more than a day old.

In CI, `.github/workflows/starpod-dev-staging.yml` runs the same command
only on demand, one run at a time: from the Actions tab, or on a pull
request given the `run-staging` label (remove the label and add it again
to run on a later commit). Each run makes four Vercel deployments. Its
values are secrets in the repository's `staging` environment:
`pnpm staging:secrets` copies every filled-in value of `.env.staging` there,
so the file stays the one place they are edited.

Cost: Polar's sandbox is free. `show.spec.ts` takes one show
through its whole life, so a run makes four Vercel deployments: two site
builds (the preview and production) and two static pages (the new project's
placeholder and the offline page). A new check goes on that show where it can. Resend's free tier covers the
handful of emails.
