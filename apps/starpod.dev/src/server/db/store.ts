// Reads and writes the platform's rows. Unions go in as a discriminant
// column plus a JSON payload and come out parsed, so callers only ever hold
// the types in ../model.
import { and, asc, count, desc, eq, exists, gte, inArray, isNotNull, isNull, lt, min, ne, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import * as v from 'valibot';

import { expiryCutoff, HOUSE_ACCOUNT } from '../house-account';
import {
  DeploymentSchema,
  DomainSchema,
  FeedSnapshotSchema,
  PlanSchema,
  PublicationSchema,
  ShowSettingsSchema,
  hue,
  type Deployment,
  type DnsRecord,
  type Domain,
  type FeedRead,
  type FeedSnapshot,
  type Plan,
  type Publication,
  type Show,
  type ShowSettings
} from '../model';
import { withoutHash } from '../fingerprint';
import { db } from './index';
import * as t from './schema';

const settings = (json: unknown) => v.parse(ShowSettingsSchema, json);

/** The show's owner has not deleted it. A deleted one is gone to everything but delete-show.ts. */
const present = isNull(t.show.deletingAt);

/**
 * The show, unless its owner has deleted it. What saves anything of a show's
 * has this in the write itself, so a request that was under way when the show
 * was deleted puts nothing back.
 */
const presentShow = (id: string) => and(eq(t.show.id, id), present);
const isPresent = (id: string) => sql`exists (select 1 from ${t.show} where ${presentShow(id)})`;

function toShow(row: typeof t.show.$inferSelect): Show {
  return {
    id: row.id,
    ownerId: row.ownerId,
    slug: row.slug,
    feed: v.parse(FeedSnapshotSchema, row.feed),
    draft: settings(row.draft),
    published: row.published === null ? null : settings(row.published),
    publication: row.publication === null ? null : v.parse(PublicationSchema, row.publication),
    projectId: row.projectId,
    plan: v.parse(PlanSchema, {
      ...(row.plan as object),
      state: row.planState
    }),
    claimToken: row.claimToken
  };
}

export async function getShow(id: string): Promise<Show | undefined> {
  const row = await db.query.show.findFirst({ where: and(eq(t.show.id, id), present) });
  return row && toShow(row);
}

export async function getShowBySlug(slug: string): Promise<Show | undefined> {
  const row = await db.query.show.findFirst({ where: and(eq(t.show.slug, slug), present) });
  return row && toShow(row);
}

/** Whether a show has the address, or a deleted one whose row is still there. */
export async function slugTaken(slug: string): Promise<boolean> {
  return Boolean(await db.query.show.findFirst({ columns: { id: true }, where: eq(t.show.slug, slug) }));
}

/**
 * The show a claim link names, while it can be claimed: the link is out, the
 * show is still a trial, and it is not an expired site made without an
 * account. The hourly pass may have removed such a site's project already,
 * and has to be able to finish.
 */
const claimableBy = (token: string) =>
  and(
    eq(t.show.claimToken, token),
    eq(t.show.planState, 'trial'),
    present,
    or(ne(t.show.ownerId, HOUSE_ACCOUNT.id), gte(t.show.createdAt, expiryCutoff()))
  );

/** The show a claim link names, while it can be claimed. */
export async function getShowByClaimToken(token: string): Promise<Show | undefined> {
  const row = await db.query.show.findFirst({
    where: claimableBy(token)
  });
  return row && toShow(row);
}

export async function showsOf(ownerId: string): Promise<Show[]> {
  const rows = await db.query.show.findMany({
    where: and(eq(t.show.ownerId, ownerId), present),
    orderBy: desc(t.show.createdAt)
  });
  return rows.map(toShow);
}

/** Whether one of the owner's shows has had Standard, deleted ones included while they still have a row. */
export async function hasHadStandard(ownerId: string): Promise<boolean> {
  const row = await db.query.show.findFirst({
    columns: { id: true },
    where: and(eq(t.show.ownerId, ownerId), ne(t.show.planState, 'trial'))
  });
  return row !== undefined;
}

/**
 * The shows in the rows the hourly pass walks, without any it can't read, such
 * as one that a later version of Studio saved: that one is logged, and the
 * others still get their turn.
 */
const readable = (rows: (typeof t.show.$inferSelect)[]): Show[] =>
  rows.flatMap((row) => {
    try {
      return toShow(row);
    } catch (error) {
      console.error(`[store] skipped ${row.slug}, which this version can't read`, error);
      return [];
    }
  });

/** Every show with a published site: what the feed cron walks. */
export async function publishedShows(): Promise<Show[]> {
  const rows = await db.query.show.findMany({ where: and(isNotNull(t.show.published), present) });
  return readable(rows);
}

/** Every show with a hosting project: the hourly pass checks their domains. */
/** Shows the hourly domain pass looks at: any with a project, or with a domain to release. */
export async function showsToReconcile(): Promise<Show[]> {
  const rows = await db.query.show.findMany({
    where: and(
      present,
      or(
        isNotNull(t.show.projectId),
        exists(db.select({ name: t.domain.name }).from(t.domain).where(eq(t.domain.showId, t.show.id)))
      )
    )
  });
  return readable(rows);
}

const planColumns = ({ state: planState, ...plan }: Plan) => ({ planState, plan });
/** A plan change: one that leaves trial spends any claim link, so the link ends with the trial. */
const planChange = (plan: Plan) => ({ ...planColumns(plan), ...(plan.state === 'trial' ? {} : { claimToken: null }) });

/** Writes the whole show, uncounted: for staff's, and fixtures. */
export async function saveShow(show: Show): Promise<void> {
  const row = { ...show, ...planColumns(show.plan) };
  await db
    .insert(t.show)
    .values(row)
    .onConflictDoUpdate({ target: t.show.id, set: row });
}

// The plan, the draft and the publication have guarded writes of their own.
export type ShowChange = Partial<Pick<Show, 'feed' | 'projectId'>>;

/**
 * Writes only the given fields. Billing, publishing and the feed cron each
 * hold a show across slow calls, so a whole-row write from one would undo
 * what another saved meanwhile, such as a canceled plan.
 */
export async function updateShow(id: string, change: ShowChange): Promise<void> {
  await db.update(t.show).set(change).where(presentShow(id));
}

/**
 * Takes another feed's title, artwork and the rest, and its address in the
 * draft, if `ownerId` still owns the show, and says whether it did. The
 * fingerprint stays, and so does what feed-down.ts noted: they are of the feed
 * the site was built from, until a Publish builds it from another.
 */
export async function moveFeed(id: string, ownerId: string, feed: FeedSnapshot): Promise<boolean> {
  const result = await db
    .update(t.show)
    .set({
      // A patch leaves out what is null, so a show with nothing noted gets no empty fields.
      feed: sql`json_patch(${JSON.stringify(feed)}, json_object(
        'fingerprint', json_extract(${t.show.feed}, '$.fingerprint'),
        'down', json_extract(${t.show.feed}, '$.down'),
        'downTold', json_extract(${t.show.feed}, '$.downTold')))`,
      draft: sql`json_set(${t.show.draft}, '$.rssFeed', ${feed.url})`
    })
    .where(and(presentShow(id), eq(t.show.ownerId, ownerId)));
  return result.rowsAffected > 0;
}

/**
 * Replaces the draft, if `ownerId` still owns the show, and says whether it
 * did: an autosave the former owner sent before a claim can't land after it.
 * The feed address stays: only moveFeed changes it, with the title and artwork
 * that go with it, so a page that hasn't heard of a move can't undo half of it.
 */
export async function saveDraft(id: string, ownerId: string, draft: ShowSettings): Promise<boolean> {
  const result = await db
    .update(t.show)
    .set({ draft: sql`json_set(${JSON.stringify(draft)}, '$.rssFeed', ${t.show.draft} -> '$.rssFeed')` })
    .where(and(presentShow(id), eq(t.show.ownerId, ownerId)));
  return result.rowsAffected > 0;
}

/**
 * Applies `change` to the draft as it is stored, if `ownerId` still owns the
 * show, and answers with what was saved. Like changePlan, it starts again
 * from the newer draft when another edit landed first, so neither is lost.
 * `change` answers undefined to save nothing.
 */
export async function changeDraft(
  id: string,
  ownerId: string,
  change: (draft: ShowSettings) => ShowSettings | undefined
): Promise<ShowSettings | undefined> {
  const owned = and(presentShow(id), eq(t.show.ownerId, ownerId));
  for (;;) {
    const row = await db.query.show.findFirst({ columns: { draft: true }, where: owned });
    const draft = row && change(settings(row.draft));
    if (!draft) return undefined;
    const { rowsAffected } = await db
      .update(t.show)
      .set({ draft })
      .where(and(owned, eq(t.show.draft, row.draft)));
    if (rowsAffected) return draft;
  }
}

/**
 * Puts out the show's claim link (replacing any earlier one), or withdraws
 * it with null, and says whether it did. It lands only while `ownerId` owns
 * the show, and a new link only while the show is a trial: a request the
 * former owner sent before a claim changes nothing after it.
 */
export async function setClaimToken(id: string, ownerId: string, token: string | null): Promise<boolean> {
  const result = await db
    .update(t.show)
    .set({ claimToken: token })
    .where(
      and(presentShow(id), eq(t.show.ownerId, ownerId), token === null ? undefined : eq(t.show.planState, 'trial'))
    );
  return result.rowsAffected > 0;
}

/**
 * Hands the show a claim link names to `ownerId`, in one write that lands
 * only while the show can be claimed by it (claimableBy), and spends the
 * link. Of two claims at once exactly one gets the show; a show that
 * subscribed meanwhile stays its owner's. A domain that was never live goes
 * in the same transaction, on the same conditions, so it's lost only to a claim
 * that lands. `lock` must still hold the show's domain lock.
 */
export async function claimShow(token: string, ownerId: string, lock: string): Promise<Show | undefined> {
  const claimable = and(claimableBy(token), eq(t.show.domainLock, lock));
  const [, [row]] = await db.batch([
    db
      .delete(t.domain)
      .where(
        and(
          ne(t.domain.state, 'live'),
          sql`json_extract(${t.domain.payload}, '$.kept') is not 1`,
          inArray(t.domain.showId, db.select({ id: t.show.id }).from(t.show).where(claimable))
        )
      ),
    db.update(t.show).set({ ownerId, claimToken: null, contactWebhook: null, createdBy: sql`coalesce(${t.show.createdBy}, ${t.show.ownerId})` }).where(claimable).returning()
  ]);
  return row && toShow(row);
}

/** Records an account if it isn't there yet: the house account sites made without one belong to. */
export async function ensureAccount({ id, name, email }: { id: string; name: string; email: string }): Promise<void> {
  await db.insert(t.user).values({ id, name, email, emailVerified: false }).onConflictDoNothing();
}

/** The account's sign-in address. */
export async function emailOf(userId: string): Promise<string | undefined> {
  const row = await db.query.user.findFirst({ columns: { email: true }, where: eq(t.user.id, userId) });
  return row?.email;
}

/** The webhook that the show's contact form messages go to, if `ownerId`, who owns the show, chose one. */
export async function contactWebhookOf(id: string, ownerId: string): Promise<string | undefined> {
  const row = await db.query.show.findFirst({
    columns: { contactWebhook: true },
    where: and(presentShow(id), eq(t.show.ownerId, ownerId))
  });
  return row?.contactWebhook ?? undefined;
}

/** Saves it, or null for none, if `ownerId` still owns the show, and says whether it did. */
export async function saveContactWebhook(id: string, ownerId: string, contactWebhook: string | null): Promise<boolean> {
  const result = await db
    .update(t.show)
    .set({ contactWebhook })
    .where(and(presentShow(id), eq(t.show.ownerId, ownerId)))
    .catch(() => {
      // The database's own error repeats the address, which is a secret.
      throw new Error('Could not save the contact form’s webhook.');
    });
  return result.rowsAffected > 0;
}

/** Who made the show; recorded by the time it first changes hands. */
export async function creatorOf(id: string): Promise<string | undefined> {
  const row = await db.query.show.findFirst({ columns: { createdBy: true }, where: eq(t.show.id, id) });
  return row?.createdBy ?? undefined;
}

/**
 * Applies `change` to the stored plan, and says whether the show was there
 * to change. The write lands only if the plan is still the one `change` saw,
 * and otherwise starts again from the newer one, so two webhooks at once
 * can't write back a plan the other replaced. Given `ownerId`, it lands only
 * while that owner holds the show.
 */
export async function changePlan(id: string, change: (plan: Plan) => Plan, ownerId?: string): Promise<boolean> {
  const owned = and(present, ownerId === undefined ? undefined : eq(t.show.ownerId, ownerId));
  for (;;) {
    const row = await db.query.show.findFirst({
      columns: { planState: true, plan: true },
      where: and(eq(t.show.id, id), owned)
    });
    if (!row) return false;
    const next = change(v.parse(PlanSchema, { ...(row.plan as object), state: row.planState }));
    const { rowsAffected } = await db
      .update(t.show)
      .set(planChange(next))
      .where(and(eq(t.show.id, id), owned, eq(t.show.planState, row.planState), eq(t.show.plan, row.plan)));
    if (rowsAffected) return true;
  }
}

/** Records a new build, and throws if it is already recorded. */
export async function saveDeployment(
  showId: string,
  deployment: Deployment
): Promise<void> {
  const { state, ...payload } = deployment;
  const now = Date.now();
  await db.run(sql`
    insert into deployment (id, show_id, state, payload, created_at, updated_at)
    select ${deployment.id}, ${showId}, ${state}, ${JSON.stringify(payload)}, ${now}, ${now}
    where ${isPresent(showId)}`);
}

/**
 * Saves `next` only if the build is still in state `from`, and says whether
 * it did. False means that it settled first, or that its row is gone:
 * deleted, or replaced by the host's (recordSubmitted).
 */
export async function moveDeployment(id: string, from: Deployment['state'], next: Deployment): Promise<boolean> {
  const { state, ...payload } = next;
  const result = await db
    .update(t.deployment)
    .set({ state, payload: keepingOrigin(payload) })
    .where(and(eq(t.deployment.id, id), eq(t.deployment.state, from)));
  return result.rowsAffected > 0;
}

/**
 * A new payload for a deployment's row that keeps where the build came from:
 * `by`, the owner a preview was reserved for, and `ref`, the pending row the
 * host's row replaced. Every later write keeps both, so two that settle one
 * build at once agree on whose it is.
 */
const keepingOrigin = (payload: object) =>
  sql`json_patch(${JSON.stringify(payload)}, json_object(
    'by', json_extract(deployment.payload, '$.by'), 'ref', json_extract(deployment.payload, '$.ref')))`;

const toDeployment = (row: typeof t.deployment.$inferSelect): Deployment =>
  v.parse(DeploymentSchema, { ...(row.payload as object), state: row.state });

export async function getDeployment(
  id: string
): Promise<(Deployment & { showId: string }) | undefined> {
  const row = await db.query.deployment.findFirst({
    where: eq(t.deployment.id, id)
  });
  return row && { ...toDeployment(row), showId: row.showId };
}

/** Newest first. */
export async function deploymentsOf(showId: string): Promise<Deployment[]> {
  const rows = await db.query.deployment.findMany({
    where: eq(t.deployment.showId, showId),
    orderBy: desc(t.deployment.createdAt)
  });
  return rows.map(toDeployment);
}

/** Shows the account created that are still on a trial, whoever owns them now. */
export async function countTrialShows(createdBy: string): Promise<number> {
  const [row] = await db
    .select({ n: count() })
    .from(t.show)
    .where(and(eq(t.show.createdBy, createdBy), eq(t.show.planState, 'trial'), present));
  return row?.n ?? 0;
}

const madeAndDeleted = (createdBy: string) => and(eq(t.show.createdBy, createdBy), isNotNull(t.show.deletingAt));

/** When each show the account created was deleted, whoever deleted it, oldest first: those that still have a row. */
export async function deletionsOf(createdBy: string): Promise<Date[]> {
  const rows = await db.select({ at: t.show.deletingAt }).from(t.show).where(madeAndDeleted(createdBy));
  return rows.map(({ at }) => at!).sort((a, b) => a.getTime() - b.getTime());
}

/**
 * Creates the show, if its owner has created fewer than `max.trials` that are
 * still on a trial and fewer than `max.deleted` that were deleted and still
 * have a row, and says whether it did. Counted in the write itself, so
 * requests at once can't all pass.
 */
export async function createShowWithin(show: Show, max: { trials: number; deleted: number }): Promise<boolean> {
  const { state, ...plan } = show.plan;
  const now = Date.now();
  const result = await db.run(sql`
    insert into ${t.show} (id, owner_id, created_by, slug, feed, draft, build_seq, plan_state, plan, created_at, updated_at)
    select ${show.id}, ${show.ownerId}, ${show.ownerId}, ${show.slug}, ${JSON.stringify(show.feed)},
      ${JSON.stringify(show.draft)}, 0, ${state}, ${JSON.stringify(plan)}, ${now}, ${now}
    where (select count(*) from ${t.show} where ${t.show.createdBy} = ${show.ownerId} and ${t.show.planState} = 'trial' and ${present}) < ${max.trials}
      and (select count(*) from ${t.show} where ${madeAndDeleted(show.ownerId)}) < ${max.deleted}`);
  return result.rowsAffected > 0;
}

/** A site made without an account: who asked for it, and the key that replays the request. */
export type Creation = { key: string; client: string; claimToken: string };

/** How many such sites a window or an all-time count allows; see ../limits.ts. */
export type CreationCaps = {
  /** Sites this client created since `hourAgo` and since `dayAgo`. */
  perClientHour: number;
  perClientDay: number;
  /** Sites every caller with no account created since `hourAgo`. */
  perHour: number;
  /** Agent sites nobody has claimed, whenever they were made. */
  unclaimed: number;
  /** One client's share once half of `perHour`, or of `unclaimed`, is used. */
  busy: { perClientHour: number; perClientUnclaimed: number };
  hourAgo: Date;
  dayAgo: Date;
};

/** Agent sites: made by the house account, still a trial, their claim link unspent. */
const unclaimedSites = (houseId: string) =>
  sql`(select count(*) from ${t.show} where ${t.show.createdBy} = ${houseId}
    and ${t.show.planState} = 'trial' and ${t.show.claimToken} is not null)`;

/** The ones this client made. */
const unclaimedSitesOf = (houseId: string, client: string) =>
  sql`(select count(*) from ${t.show} where ${t.show.createdBy} = ${houseId} and ${t.show.creationClient} = ${client}
    and ${t.show.planState} = 'trial' and ${t.show.claimToken} is not null)`;

/** Sites every caller with no account created since `since`. */
const sitesSince = (houseId: string, since: Date) =>
  sql`(select count(*) from ${t.show} where ${t.show.createdBy} = ${houseId}
    and ${t.show.createdAt} >= ${since.getTime()})`;

/**
 * Creates a site with no account behind it, its claim link already out, if every cap in
 * `caps` still has room, and says whether it did. Counted in the write itself,
 * as createShowWithin does, so requests at once can't all pass. False also
 * means the address or the key is taken: showByCreationKey tells which.
 */
export async function createShowWithoutAccount(
  show: Show,
  { key, client, claimToken }: Creation,
  caps: CreationCaps
): Promise<boolean> {
  const { state, ...plan } = show.plan;
  const now = Date.now();
  const mine = (since: Date) =>
    sql`(select count(*) from ${t.show} where ${t.show.creationClient} = ${client} and ${t.show.createdAt} >= ${since.getTime()})`;
  const result = await db.run(sql`
    insert into ${t.show} (id, owner_id, created_by, slug, feed, draft, build_seq, plan_state, plan,
      claim_token, creation_key, creation_client, created_at, updated_at)
    select ${show.id}, ${show.ownerId}, ${show.ownerId}, ${show.slug}, ${JSON.stringify(show.feed)},
      ${JSON.stringify(show.draft)}, 0, ${state}, ${JSON.stringify(plan)},
      ${claimToken}, ${key}, ${client}, ${now}, ${now}
    where ${unclaimedSites(show.ownerId)} < ${caps.unclaimed}
      and ${mine(caps.hourAgo)} < ${caps.perClientHour}
      and ${mine(caps.dayAgo)} < ${caps.perClientDay}
      and ${sitesSince(show.ownerId, caps.hourAgo)} < ${caps.perHour}
      and (${sitesSince(show.ownerId, caps.hourAgo)} * 2 < ${caps.perHour}
        or ${mine(caps.hourAgo)} < ${caps.busy.perClientHour})
      and (${unclaimedSites(show.ownerId)} * 2 < ${caps.unclaimed}
        or ${unclaimedSitesOf(show.ownerId, client)} < ${caps.busy.perClientUnclaimed})
    on conflict do nothing`);
  return result.rowsAffected > 0;
}

/** The site a creation's Idempotency-Key already made, so a lost answer is sent again. */
export async function showByCreationKey(key: string): Promise<Show | undefined> {
  const row = await db.query.show.findFirst({ where: eq(t.show.creationKey, key) });
  return row && toShow(row);
}

export type CreationCounts = { unclaimed: number; clientUnclaimed: number; clientHour: number; clientDay: number; hour: number };

/** What those caps count now, for a refusal that says which one was reached. */
export async function siteCountsForClient(
  houseId: string,
  client: string,
  { hourAgo, dayAgo }: Pick<CreationCaps, 'hourAgo' | 'dayAgo'>
): Promise<CreationCounts> {
  const mine = (since: Date) => and(eq(t.show.creationClient, client), gte(t.show.createdAt, since));
  const [row] = await db
    .select({
      unclaimed: unclaimedSites(houseId).mapWith(Number),
      clientUnclaimed: unclaimedSitesOf(houseId, client).mapWith(Number),
      clientHour: sql<number>`(select count(*) from ${t.show} where ${mine(hourAgo)})`.mapWith(Number),
      clientDay: sql<number>`(select count(*) from ${t.show} where ${mine(dayAgo)})`.mapWith(Number),
      hour: sitesSince(houseId, hourAgo).mapWith(Number)
    })
    .from(sql`(select 1)`);
  return row ?? { unclaimed: 0, clientUnclaimed: 0, clientHour: 0, clientDay: 0, hour: 0 };
}

/** A site the house account still holds, as the expiry pass reads it. */
export type AgentSite = { id: string; slug: string; projectId: string | null; createdAt: Date };

/**
 * Agent sites nobody claimed that were made before `before`: what the hourly
 * pass removes. With `id`, only that one, so the pass can read it again under
 * the show's locks before it removes anything.
 */
export async function expiredUnclaimedSites(houseId: string, before: Date, id?: string): Promise<AgentSite[]> {
  return db
    .select({ id: t.show.id, slug: t.show.slug, projectId: t.show.projectId, createdAt: t.show.createdAt })
    .from(t.show)
    .where(and(expiredUnclaimedSite(houseId, before), id === undefined ? undefined : eq(t.show.id, id)))
    .orderBy(asc(t.show.createdAt));
}

const expiredUnclaimedSite = (houseId: string, before: Date) =>
  and(
    eq(t.show.createdBy, houseId),
    eq(t.show.ownerId, houseId),
    eq(t.show.planState, 'trial'),
    isNotNull(t.show.claimToken),
    sql`${t.show.createdAt} < ${before.getTime()}`
  );

/**
 * Deletes an expired unclaimed site, and says whether it did. The write checks
 * again that the show is still the house account's, still a trial, still
 * unclaimed and still older than `before`, and that `lock` still holds its
 * domain lock, which a claim needs too (claimShow): a claim that landed since
 * keeps the show. Its builds and domains go with the row.
 */
export async function deleteUnclaimedShow(
  houseId: string,
  { id }: Pick<AgentSite, 'id'>,
  before: Date,
  lock: string
): Promise<boolean> {
  const result = await db
    .delete(t.show)
    .where(and(eq(t.show.id, id), expiredUnclaimedSite(houseId, before), eq(t.show.domainLock, lock)));
  return result.rowsAffected > 0;
}

/** When the show was made: the claim page says so, and a hosting project from before then isn't the show's. */
export async function createdAtOf(id: string): Promise<Date | undefined> {
  const row = await db.query.show.findFirst({ columns: { createdAt: true }, where: eq(t.show.id, id) });
  return row?.createdAt;
}

/**
 * Counts one use of `key` in its current window, and says how many that
 * makes and when the window ends. In Better Auth's rate limit table, under
 * our own keys: it deletes rows whose last_request is old, and ours hold the
 * window's end there, so none goes early.
 */
export async function countUse(key: string, windowMs: number, now: number): Promise<{ count: number; endsAt: number }> {
  const { count: uses, lastRequest: endsAt } = t.rateLimit;
  const [row] = await db
    .insert(t.rateLimit)
    .values({ id: crypto.randomUUID(), key, count: 1, lastRequest: now + windowMs })
    .onConflictDoUpdate({
      target: t.rateLimit.key,
      set: {
        count: sql`case when ${endsAt} <= ${now} then 1 else ${uses} + 1 end`,
        lastRequest: sql`case when ${endsAt} <= ${now} then ${now + windowMs} else ${endsAt} end`
      }
    })
    .returning({ count: uses, endsAt });
  return row;
}

const isPreview = sql`json_extract(${t.deployment.payload}, '$.target') = 'preview'`;

/**
 * Which counted previews: an account's, one show's of those, or everyone's.
 * `exceptFor` leaves one account out of everyone's, so the house account's builds
 * don't use up what signed-in people may build (see ../limits.ts).
 * `rebuilds` leaves out each show's first preview.
 */
type Counted = { countedFor?: string; exceptFor?: string; showId?: string; rebuilds?: boolean; since: Date };
const earlier = alias(t.deployment, 'earlier');
const isRebuild = sql`exists (select 1 from ${t.deployment} as "earlier" where ${earlier.showId} = ${t.deployment.showId} and ${earlier.countedFor} is not null and (${earlier.createdAt}, "earlier".rowid) < (${t.deployment.createdAt}, ${t.deployment}.rowid))`;
const counted = ({ countedFor, exceptFor, showId, rebuilds, since }: Counted) =>
  and(
    countedFor === undefined ? isNotNull(t.deployment.countedFor) : eq(t.deployment.countedFor, countedFor),
    exceptFor === undefined ? undefined : ne(t.deployment.countedFor, exceptFor),
    showId === undefined ? undefined : eq(t.deployment.showId, showId),
    rebuilds ? isRebuild : undefined,
    gte(t.deployment.createdAt, since)
  );

/** How many previews count, and when the earliest started, for when the count next drops. */
export async function countPreviews(which: Counted): Promise<{ count: number; oldest: Date | null }> {
  const [row] = await db
    .select({ count: count(), oldest: min(t.deployment.createdAt) })
    .from(t.deployment)
    .where(counted(which));
  return { count: row?.count ?? 0, oldest: row?.oldest ?? null };
}

/** When each of the show's production builds since `since` started, whatever started them, earliest first. */
export async function productionBuildsSince(showId: string, since: Date): Promise<Date[]> {
  const rows = await db
    .select({ at: t.deployment.createdAt })
    .from(t.deployment)
    .where(
      and(
        eq(t.deployment.showId, showId),
        gte(t.deployment.createdAt, since),
        sql`json_extract(${t.deployment.payload}, '$.target') = 'production'`,
        sql`json_extract(${t.deployment.payload}, '$.offline') is null`
      )
    )
    .orderBy(asc(t.deployment.createdAt));
  return rows.map(({ at }) => at);
}

const buildingPreview = (showId: string, since: Date) =>
  and(eq(t.deployment.showId, showId), eq(t.deployment.state, 'building'), isPreview, gte(t.deployment.createdAt, since));

/** The show's preview marked building, if one started since `since`. */
export async function previewBuildingSince(showId: string, since: Date): Promise<string | undefined> {
  const [row] = await db
    .select({ id: t.deployment.id })
    .from(t.deployment)
    .where(buildingPreview(showId, since))
    .orderBy(desc(t.deployment.createdAt))
    .limit(1);
  return row?.id;
}

/**
 * Records a preview before it's built, and says whether it did: only while
 * `ownerId` owns the show, none has been building since `alone`, and each
 * count is under its `max`. One write, so requests at once can't all pass.
 */
export async function reservePreview(
  { id, showId, ownerId, countedFor, at }: { id: string; showId: string; ownerId: string; countedFor: string | null; at: Date },
  { alone, caps }: { alone?: Date; caps: (Counted & { max: number })[] }
): Promise<boolean> {
  // `by` is for recordSubmitted: whose it is, should the show be claimed.
  const payload = JSON.stringify({ id, target: 'preview', startedAt: at.toISOString(), by: ownerId });
  const allowed = and(
    sql`exists (select 1 from ${t.show} where ${t.show.id} = ${showId} and ${t.show.ownerId} = ${ownerId} and ${present})`,
    alone && sql`not exists (select 1 from ${t.deployment} where ${buildingPreview(showId, alone)})`,
    ...caps.map((cap) => sql`(select count(*) from ${t.deployment} where ${counted(cap)}) < ${cap.max}`)
  );
  const result = await db.run(sql`
    insert into ${t.deployment} (id, show_id, state, payload, counted_for, created_at, updated_at)
    select ${id}, ${showId}, 'building', ${payload}, ${countedFor}, ${at.getTime()}, ${at.getTime()}
    where ${allowed}`);
  return result.rowsAffected > 0;
}

/** How long a lock is held without being renewed. A call to the host made under one gives up sooner. */
export const LOCK_MS = 2 * 60_000;

/**
 * A show's leased locks: `submit` while a production build is being sent,
 * `domain` while its domain changes. A holder that stops is overtaken once
 * its lease lapses; one that is slow renews it.
 */
export type LockKind = 'submit' | 'domain';
const LOCKS = {
  submit: { token: t.show.submitLock, at: t.show.submitLockAt, set: (token: string | null, at: number | null) => ({ submitLock: token, submitLockAt: at }) },
  domain: { token: t.show.domainLock, at: t.show.domainLockAt, set: (token: string | null, at: number | null) => ({ domainLock: token, domainLockAt: at }) }
};

/** Takes the show's lock for `token`, unless someone else holds it. A deleted show's is only for deleting it. */
export async function takeLock(kind: LockKind, showId: string, token: string, deleting = false): Promise<boolean> {
  const lock = LOCKS[kind];
  const now = Date.now();
  const rows = await db
    .update(t.show)
    .set(lock.set(token, now))
    .where(
      and(
        eq(t.show.id, showId),
        deleting ? isNotNull(t.show.deletingAt) : present,
        sql`(${lock.token} is null or ${lock.at} < ${now - LOCK_MS})`
      )
    )
    .returning({ id: t.show.id });
  return rows.length > 0;
}

/** Renews the lock's lease, if `token` still holds it. */
export async function renewLock(kind: LockKind, showId: string, token: string): Promise<boolean> {
  const lock = LOCKS[kind];
  const rows = await db
    .update(t.show)
    .set(lock.set(token, Date.now()))
    .where(and(eq(t.show.id, showId), eq(lock.token, token)))
    .returning({ id: t.show.id });
  return rows.length > 0;
}

export async function releaseLock(kind: LockKind, showId: string, token: string): Promise<void> {
  const lock = LOCKS[kind];
  await db
    .update(t.show)
    .set(lock.set(null, null))
    .where(and(eq(t.show.id, showId), eq(lock.token, token)));
}

/** The next production build's number for the show. */
export async function nextBuildSeq(showId: string): Promise<number> {
  const [row] = await db
    .update(t.show)
    .set({ buildSeq: sql`${t.show.buildSeq} + 1` })
    .where(eq(t.show.id, showId))
    .returning({ seq: t.show.buildSeq });
  if (!row) throw new Error(`No show ${showId}`);
  return row.seq;
}

/**
 * Publishes a ready build's settings, in one write that lands only if
 * nothing newer is published: two builds turning ready at once can't leave
 * the older one published, whichever settles first.
 */
export async function publishIfNewer(
  showId: string,
  { seq, build, settings: published, siteUrl, fingerprint }: { seq: number; build: number; settings: ShowSettings; siteUrl: string; fingerprint: string }
): Promise<boolean> {
  const publication: Publication = { seq, build, siteUrl };
  const rows = await db
    .update(t.show)
    .set({
      published,
      publication,
      feed: sql`json_set(${t.show.feed}, '$.fingerprint', ${fingerprint})`
    })
    .where(
      and(
        presentShow(showId),
        // Ordered by (settings version, build): a later rebuild of the same
        // settings may update the address and fingerprint, an earlier one not.
        sql`(coalesce(json_extract(${t.show.publication}, '$.seq'), -1), coalesce(json_extract(${t.show.publication}, '$.build'), -1)) < (${seq}, ${build})`
      )
    )
    .returning({ id: t.show.id });
  return rows.length > 0;
}

/**
 * Saves the hourly pass's read of the feed of the publication `build` made;
 * one published meanwhile may be from another. A fingerprint from
 * before it covered edits becomes this read's, or none would be noticed until
 * the next build.
 */
export async function saveFeedRead(showId: string, read: FeedRead, build: number | undefined): Promise<void> {
  const published = sql`json_extract(${t.show.feed}, '$.fingerprint')`;
  await db
    .update(t.show)
    .set({
      feed: sql`json_set(${t.show.feed}, '$.read', json(${JSON.stringify(read)}), '$.fingerprint',
        iif(${published} = ${withoutHash(read.fingerprint)}, ${read.fingerprint}, ${published}))`
    })
    .where(and(eq(t.show.id, showId), sql`json_extract(${t.show.publication}, '$.build') is ${build ?? null}`));
}

/**
 * Notes on the publication `build` made what its owner was told. One published
 * meanwhile stays without the note: it ended the failures the owner heard of.
 */
export async function saveTold(showId: string, build: number, told: NonNullable<Publication['told']>): Promise<void> {
  await db
    .update(t.show)
    .set({ publication: sql`json_set(${t.show.publication}, '$.told', ${told})` })
    .where(and(presentShow(showId), sql`json_extract(${t.show.publication}, '$.build') = ${build}`));
}

/** Counts a pass at `now` that couldn't read the feed at `url`. The first one is when the feed went down. */
export async function countFeedDown(showId: string, url: string, now: number): Promise<void> {
  const first: NonNullable<FeedSnapshot['down']> = { url, since: now, passes: 1 };
  await db
    .update(t.show)
    .set({
      feed: sql`case when json_extract(${t.show.feed}, '$.down.url') is ${url}
        then json_set(${t.show.feed}, '$.down.passes', json_extract(${t.show.feed}, '$.down.passes') + 1)
        else json_set(${t.show.feed}, '$.down', json(${JSON.stringify(first)})) end`
    })
    .where(presentShow(showId));
}

export async function clearFeedDown(showId: string): Promise<void> {
  await db
    .update(t.show)
    .set({ feed: sql`json_remove(${t.show.feed}, '$.down')` })
    .where(presentShow(showId));
}

/** Notes that the owner was sent mail number `mails` at `at`, about the feed that went down at `since`. */
export async function saveFeedDownTold(showId: string, since: number, mails: number, at: number): Promise<void> {
  const told = sql`json_set(${t.show.feed}, '$.downTold', ${at})`;
  await db
    .update(t.show)
    .set({
      feed: sql`case when json_extract(${t.show.feed}, '$.down.since') = ${since}
        then json_set(${told}, '$.down.mails', ${mails}) else ${told} end`
    })
    .where(presentShow(showId));
}

export async function deleteDeployment(id: string): Promise<void> {
  await db.delete(t.deployment).where(eq(t.deployment.id, id));
}

/**
 * Replaces a pending build's row with the host's, in one batch; it still
 * counts, from when it started. A preview whose show was claimed since it
 * was reserved fails instead: it is the former owner's, so the new one never
 * sees it, but it was built and counts. So does one whose show was deleted.
 * Says whether it was recorded.
 */
export async function recordSubmitted(showId: string, pendingId: string, deployment: Deployment): Promise<boolean> {
  const { state, ...payload } = deployment;
  const now = Date.now();
  const lost = sql`(not ${isPresent(showId)} or exists (
    select 1 from deployment d join show s on s.id = d.show_id
    where d.id = ${pendingId} and json_extract(d.payload, '$.by') <> s.owner_id))`;
  const kept = (column: string) => sql`(select ${sql.identifier(column)} from deployment where id = ${pendingId})`;
  const message = 'This show changed hands before the build was recorded.';
  const [, , , recorded] = await db.batch([
    // The lookup of a lost answer may have recorded it first.
    db.run(sql`
      insert into deployment (id, show_id, state, payload, counted_for, created_at, updated_at)
      select ${deployment.id}, ${showId}, ${state}, ${JSON.stringify({ ...payload, ref: pendingId })}, ${kept('counted_for')},
        coalesce(${kept('created_at')}, ${now}), ${now}
      where not ${lost}
      on conflict do nothing`),
    db.run(sql`delete from deployment where id = ${pendingId} and not ${lost}`),
    db.run(sql`
      update deployment set state = 'error', payload = ${keepingOrigin({ id: pendingId, target: deployment.target, message })}
      where id = ${pendingId}`),
    db.select({ id: t.deployment.id }).from(t.deployment).where(eq(t.deployment.id, deployment.id))
  ]);
  return recorded.length > 0;
}

/** The show's build that was first recorded as `pendingId`, under the host's ID since. */
export async function recordedAs(showId: string, pendingId: string): Promise<string | undefined> {
  const row = await db.query.deployment.findFirst({
    columns: { id: true },
    where: and(eq(t.deployment.showId, showId), sql`json_extract(${t.deployment.payload}, '$.ref') = ${pendingId}`)
  });
  return row?.id;
}

/** The deployments still building, oldest first, but not a deleted show's. */
export async function buildingDeploymentIds(): Promise<string[]> {
  const rows = await db.query.deployment.findMany({
    columns: { id: true },
    where: and(
      eq(t.deployment.state, 'building'),
      // Looked up by key, a build at a time: a list of the shows would read them all.
      exists(db.select({ id: t.show.id }).from(t.show).where(and(eq(t.show.id, t.deployment.showId), present)))
    ),
    orderBy: t.deployment.createdAt
  });
  return rows.map((row) => row.id);
}

/** `since`: when the name was recorded for the show. */
export type NamedDomain = { name: string; showId: string; domain: Domain; since: Date };

/**
 * Saves the domain only if it is still in state `from`, and says whether it
 * did. Of several polling tabs applying the same transition at once,
 * exactly one wins and runs what follows.
 */
export async function moveDomain(
  showId: string,
  name: string,
  from: Domain['state'],
  domain: Domain,
  lock: string
): Promise<boolean> {
  const { state, ...payload } = domain;
  const result = await db
    .update(t.domain)
    .set({ state, payload })
    .where(and(eq(t.domain.name, name), eq(t.domain.state, from), holdsDomainLock(showId, lock)));
  return result.rowsAffected > 0;
}

/** The domain is the show's, and `lock` still holds the show's domain lock. */
const holdsDomainLock = (showId: string, lock: string) =>
  and(
    eq(t.domain.showId, showId),
    sql`exists (select 1 from ${t.show} where ${t.show.id} = ${showId} and ${t.show.domainLock} = ${lock})`
  );

const toDomain = (row: typeof t.domain.$inferSelect): NamedDomain => ({
  name: row.name,
  showId: row.showId,
  since: row.createdAt,
  domain: v.parse(DomainSchema, {
    ...(row.payload as object),
    state: row.state
  })
});

export async function getDomain(name: string): Promise<NamedDomain | undefined> {
  const row = await db.query.domain.findFirst({ where: eq(t.domain.name, name) });
  return row && toDomain(row);
}

export async function domainsOf(showId: string): Promise<NamedDomain[]> {
  const rows = await db.query.domain.findMany({
    where: eq(t.domain.showId, showId)
  });
  return rows.map(toDomain);
}

/**
 * Records a new domain, or answers false when the name, or another domain
 * for the show, is already recorded.
 */
/**
 * Records a new domain for the show, if the name is free and `lock` still
 * holds the show's domain lock: a request that lost its lease can't reserve
 * a name another request has since removed.
 */
export async function reserveDomain(showId: string, name: string, domain: Domain, lock: string): Promise<boolean> {
  const { state, ...payload } = domain;
  const now = Date.now();
  const result = await db.run(sql`
    insert into ${t.domain} (name, show_id, state, payload, created_at, updated_at)
    select ${name}, ${showId}, ${state}, ${JSON.stringify(payload)}, ${now}, ${now}
    where exists (select 1 from ${t.show} where ${t.show.id} = ${showId} and ${t.show.domainLock} = ${lock})
    on conflict do nothing`);
  return result.rowsAffected > 0;
}

/** Records a domain without the lock: for fixtures and the dev pages. */
export async function addDomain(showId: string, name: string, domain: Domain): Promise<boolean> {
  const { state, ...payload } = domain;
  const rows = await db
    .insert(t.domain)
    .values({ name, showId, state, payload })
    .onConflictDoNothing()
    .returning({ name: t.domain.name });
  return rows.length > 0;
}

/** Deletes the domain, if it is still the show's and `lock` still holds its domain lock. */
export async function deleteDomain(showId: string, name: string, lock: string): Promise<boolean> {
  const result = await db.delete(t.domain).where(and(eq(t.domain.name, name), holdsDomainLock(showId, lock)));
  return result.rowsAffected > 0;
}

/**
 * Marks the show deleted, and says whether it did: only while `ownerId` owns
 * it and no subscription is paying for it, or paused. One write, so a subscription that
 * starts at the same moment either keeps the show or finds it gone. Its
 * claim link goes with it.
 */
export async function markDeleted(id: string, ownerId: string): Promise<boolean> {
  const result = await db
    .update(t.show)
    .set({ deletingAt: new Date(), claimToken: null })
    .where(and(eq(t.show.id, id), eq(t.show.ownerId, ownerId), inArray(t.show.planState, ['trial', 'canceled']), present));
  return result.rowsAffected > 0;
}

/**
 * The deleted shows that still have a row, or `id` if it is one. The one
 * deleteShow tried longest ago comes first: taking a lock updates the row.
 */
export async function deletedShows(id?: string): Promise<{ id: string; slug: string; projectId: string | null; createdAt: Date }[]> {
  return db
    .select({ id: t.show.id, slug: t.show.slug, projectId: t.show.projectId, createdAt: t.show.createdAt })
    .from(t.show)
    .where(and(isNotNull(t.show.deletingAt), id === undefined ? undefined : eq(t.show.id, id)))
    .orderBy(t.show.updatedAt);
}

// Valid, so a version of the app that doesn't know deleted shows can read the row.
const NO_FEED: FeedSnapshot = { url: '', title: '', description: '', people: [], fingerprint: '' };
const NO_SETTINGS: ShowSettings = {
  blurb: '',
  description: '',
  people: [],
  sponsors: [],
  platforms: {},
  rssFeed: '',
  theme: { accent: hue(0), mode: 'system' },
  analytics: false
};

/**
 * Clears what a deleted show's row says: its feed and its settings. Its
 * builds' records go too, but for the previews a limit counts, which hold no
 * settings. Its project's ID stays until the project is gone (forgetProject).
 */
export async function emptyDeletedShow(id: string): Promise<void> {
  const deleted = and(eq(t.show.id, id), isNotNull(t.show.deletingAt));
  await db.batch([
    db
      .delete(t.deployment)
      .where(and(inArray(t.deployment.showId, db.select({ id: t.show.id }).from(t.show).where(deleted)), isNull(t.deployment.countedFor))),
    db
      .update(t.show)
      .set({ feed: NO_FEED, draft: NO_SETTINGS, published: null, publication: null, contactWebhook: null })
      .where(deleted)
  ]);
}

/** Forgets a deleted show's hosting project, once it is gone. */
export async function forgetProject(id: string): Promise<void> {
  await db.update(t.show).set({ projectId: null }).where(and(eq(t.show.id, id), isNotNull(t.show.deletingAt)));
}

/**
 * Keeps a deleted show's row for its whole time again, for something of the show's that is still to be removed, and
 * says whether the row was there. One write, so it either stops forgetDeletedShow or comes too late.
 */
export async function keepDeletedShow(id: string): Promise<boolean> {
  const result = await db
    .update(t.show)
    .set({ deletingAt: new Date() })
    .where(and(eq(t.show.id, id), isNotNull(t.show.deletingAt)));
  return result.rowsAffected > 0;
}

/** Deletes the show's row and its previews' records, if it was deleted before `before`. */
export async function forgetDeletedShow(id: string, before: Date): Promise<void> {
  const over = and(eq(t.show.id, id), lt(t.show.deletingAt, before));
  await db.batch([
    db.delete(t.deployment).where(inArray(t.deployment.showId, db.select({ id: t.show.id }).from(t.show).where(over))),
    db.delete(t.show).where(over)
  ]);
}

/** Whether the account is one of this database's. */
export async function userExists(id: string): Promise<boolean> {
  return Boolean(await db.query.user.findFirst({ columns: { id: true }, where: eq(t.user.id, id) }));
}
