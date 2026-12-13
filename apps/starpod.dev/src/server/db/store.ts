// Reads and writes the platform's rows. Unions go in as a discriminant
// column plus a JSON payload and come out parsed, so callers only ever hold
// the types in ../model.
import { and, desc, eq, isNotNull, sql } from 'drizzle-orm';
import * as v from 'valibot';

import {
  DeploymentSchema,
  DomainSchema,
  FeedSnapshotSchema,
  PlanSchema,
  PublicationSchema,
  ShowSettingsSchema,
  type Deployment,
  type DnsRecord,
  type Domain,
  type Plan,
  type Publication,
  type Show,
  type ShowSettings
} from '../model';
import { db } from './index';
import * as t from './schema';

const settings = (json: unknown) => v.parse(ShowSettingsSchema, json);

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
    })
  };
}

export async function getShow(id: string): Promise<Show | undefined> {
  const row = await db.query.show.findFirst({ where: eq(t.show.id, id) });
  return row && toShow(row);
}

export async function getShowBySlug(slug: string): Promise<Show | undefined> {
  const row = await db.query.show.findFirst({ where: eq(t.show.slug, slug) });
  return row && toShow(row);
}

export async function showsOf(ownerId: string): Promise<Show[]> {
  const rows = await db.query.show.findMany({
    where: eq(t.show.ownerId, ownerId),
    orderBy: desc(t.show.createdAt)
  });
  return rows.map(toShow);
}

/** Every show with a published site: what the feed cron walks. */
export async function publishedShows(): Promise<Show[]> {
  const rows = await db.query.show.findMany({ where: isNotNull(t.show.published) });
  return rows.map(toShow);
}

const planColumns = ({ state: planState, ...plan }: Plan) => ({ planState, plan });

/** Writes the whole show: for creating one. Changes go through updateShow. */
export async function saveShow(show: Show): Promise<void> {
  const row = { ...show, ...planColumns(show.plan) };
  await db
    .insert(t.show)
    .values(row)
    .onConflictDoUpdate({ target: t.show.id, set: row });
}

// Publication changes only through publishIfNewer.
export type ShowChange = Partial<Pick<Show, 'feed' | 'draft' | 'projectId' | 'plan'>>;

/**
 * Writes only the given fields. Billing, publishing, the feed cron and the
 * draft each hold a show across slow calls, so a whole-row write from one
 * would undo what another saved meanwhile, such as a canceled plan.
 */
export async function updateShow(id: string, change: ShowChange): Promise<void> {
  const { plan, ...fields } = change;
  await db
    .update(t.show)
    .set({ ...fields, ...(plan && planColumns(plan)) })
    .where(eq(t.show.id, id));
}

/**
 * Applies `change` to the stored plan. The write lands only if the plan is
 * still the one `change` saw, and otherwise starts again from the newer one,
 * so two webhooks at once can't write back a plan the other replaced.
 */
export async function changePlan(id: string, change: (plan: Plan) => Plan): Promise<void> {
  for (;;) {
    const row = await db.query.show.findFirst({
      columns: { planState: true, plan: true },
      where: eq(t.show.id, id)
    });
    if (!row) return;
    const plan = v.parse(PlanSchema, { ...(row.plan as object), state: row.planState });
    const { rowsAffected } = await db
      .update(t.show)
      .set(planColumns(change(plan)))
      .where(and(eq(t.show.id, id), eq(t.show.planState, row.planState), eq(t.show.plan, row.plan)));
    if (rowsAffected) return;
  }
}

export async function saveDeployment(
  showId: string,
  deployment: Deployment
): Promise<void> {
  const { state, ...payload } = deployment;
  const row = { id: deployment.id, showId, state, payload };
  await db
    .insert(t.deployment)
    .values(row)
    .onConflictDoUpdate({ target: t.deployment.id, set: { state, payload } });
}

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

const LOCK_MS = 2 * 60_000;

/** Takes the show's submit lock for `token`, unless someone else holds it. */
export async function takeSubmitLock(showId: string, token: string): Promise<boolean> {
  const now = Date.now();
  const rows = await db
    .update(t.show)
    .set({ submitLock: token, submitLockAt: now })
    .where(
      and(
        eq(t.show.id, showId),
        sql`(${t.show.submitLock} is null or ${t.show.submitLockAt} < ${now - LOCK_MS})`
      )
    )
    .returning({ id: t.show.id });
  return rows.length > 0;
}

/** Renews the lock's lease, if `token` still holds it. */
export async function renewSubmitLock(showId: string, token: string): Promise<boolean> {
  const rows = await db
    .update(t.show)
    .set({ submitLockAt: Date.now() })
    .where(and(eq(t.show.id, showId), eq(t.show.submitLock, token)))
    .returning({ id: t.show.id });
  return rows.length > 0;
}

export async function releaseSubmitLock(showId: string, token: string): Promise<void> {
  await db
    .update(t.show)
    .set({ submitLock: null, submitLockAt: null })
    .where(and(eq(t.show.id, showId), eq(t.show.submitLock, token)));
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
        eq(t.show.id, showId),
        // Ordered by (settings version, build): a later rebuild of the same
        // settings may update the address and fingerprint, an earlier one not.
        sql`(coalesce(json_extract(${t.show.publication}, '$.seq'), -1), coalesce(json_extract(${t.show.publication}, '$.build'), -1)) < (${seq}, ${build})`
      )
    )
    .returning({ id: t.show.id });
  return rows.length > 0;
}

export async function deleteDeployment(id: string): Promise<void> {
  await db.delete(t.deployment).where(eq(t.deployment.id, id));
}

/** Replaces a pending production build's row with the host's, in one batch. */
export async function recordSubmitted(showId: string, pendingId: string, deployment: Deployment): Promise<void> {
  const { state, ...payload } = deployment;
  await db.batch([
    db.delete(t.deployment).where(eq(t.deployment.id, pendingId)),
    db.insert(t.deployment).values({ id: deployment.id, showId, state, payload })
  ]);
}

/** The deployments still building, oldest first. */
export async function buildingDeploymentIds(): Promise<string[]> {
  const rows = await db.query.deployment.findMany({
    columns: { id: true },
    where: eq(t.deployment.state, 'building'),
    orderBy: t.deployment.createdAt
  });
  return rows.map((row) => row.id);
}

export type NamedDomain = { name: string; showId: string; domain: Domain };

export async function saveDomain(
  showId: string,
  name: string,
  domain: Domain
): Promise<void> {
  const { state, ...payload } = domain;
  const row = { name, showId, state, payload };
  await db
    .insert(t.domain)
    .values(row)
    .onConflictDoUpdate({ target: t.domain.name, set: row });
}

/**
 * Saves the domain only if it is still in state `from`, and says whether it
 * did. Of several polling tabs applying the same transition at once,
 * exactly one wins and runs what follows.
 */
export async function moveDomain(
  name: string,
  from: Domain['state'],
  domain: Domain
): Promise<boolean> {
  const { state, ...payload } = domain;
  const result = await db
    .update(t.domain)
    .set({ state, payload })
    .where(
      and(
        eq(t.domain.name, name),
        eq(t.domain.state, from),
        // A domain still being attached moves only through finishAttach.
        sql`json_extract(${t.domain.payload}, '$.attaching') is null`
      )
    );
  return result.rowsAffected > 0;
}

const claimed = (name: string, claim: string) =>
  and(eq(t.domain.name, name), sql`json_extract(${t.domain.payload}, '$.attaching') = ${claim}`);

/** Hands an unfinished attachment's claim to a new attempt, if `from` still holds it. */
export async function takeOverAttach(name: string, from: string, to: string): Promise<boolean> {
  const result = await db
    .update(t.domain)
    .set({ payload: sql`json_set(${t.domain.payload}, '$.attaching', ${to})` })
    .where(claimed(name, from));
  return result.rowsAffected > 0;
}

/** Ends an attachment: the records to show, if `claim` still holds it. */
export async function finishAttach(name: string, claim: string, records: DnsRecord[]): Promise<boolean> {
  const result = await db
    .update(t.domain)
    .set({ state: 'awaiting_dns', payload: { records } })
    .where(claimed(name, claim));
  return result.rowsAffected > 0;
}

/** Deletes the domain, if `claim` still holds its attachment. */
export async function dropAttach(name: string, claim: string): Promise<boolean> {
  const result = await db.delete(t.domain).where(claimed(name, claim));
  return result.rowsAffected > 0;
}

const toDomain = (row: typeof t.domain.$inferSelect): NamedDomain => ({
  name: row.name,
  showId: row.showId,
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
export async function addDomain(showId: string, name: string, domain: Domain): Promise<boolean> {
  const { state, ...payload } = domain;
  const rows = await db
    .insert(t.domain)
    .values({ name, showId, state, payload })
    .onConflictDoNothing()
    .returning({ name: t.domain.name });
  return rows.length > 0;
}

export async function deleteDomain(name: string): Promise<void> {
  await db.delete(t.domain).where(eq(t.domain.name, name));
}
