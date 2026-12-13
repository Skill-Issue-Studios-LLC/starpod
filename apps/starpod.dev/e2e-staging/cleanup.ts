// Deletes what staging runs created. Everything a run makes carries its tag,
// `stg-<run id>-`: show slugs (so Vercel projects are `starpod-stg-…`),
// DNS record names and sign-in addresses
// (`delivered+stg-…@resend.dev`). The global teardown cleans one run's tag;
// `pnpm staging:clean` cleans every `stg-` leftover older than a day.
import { createClient, type Client } from '@libsql/client';
import { del, list } from '@vercel/blob';
import { Vercel } from '@vercel/sdk';
import { createPolar } from '@polar-sh/sdk/2026-10';

export type Sweep = {
  /** `stg-<run id>-` for one run, `stg-` for every run. */
  prefix: string;
  /** Only what was created before this; everything with the prefix when absent. */
  before?: Date;
};

const SETTINGS = [
  'TURSO_DATABASE_URL',
  'VERCEL_TEAM_ID',
  'VERCEL_TOKEN',
  'STAGING_DOMAIN',
  'BLOB_READ_WRITE_TOKEN',
  'POLAR_ACCESS_TOKEN'
] as const;

export async function cleanUp({ prefix, before }: Sweep): Promise<string[]> {
  const log: string[] = [];
  const failures: string[] = [];
  const cutoff = before?.getTime() ?? Infinity;
  // Old enough to delete. With a cutoff, an unknown age is not old.
  const aged = (createdAt: number | null | undefined) =>
    before
      ? createdAt !== null && createdAt !== undefined && createdAt < cutoff
      : true;
  // Every setting up front: a sweep that stopped halfway for a missing one
  // would have deleted some of a run's things and left the rest untraceable.
  // A provider that can't be listed is a failure; the others still run.
  const listing = (what: string, run: () => Promise<void>) =>
    run().catch((error: unknown) => {
      failures.push(
        `listing ${what}: ${error instanceof Error ? error.message : String(error)}`
      );
    });
  const missing = SETTINGS.filter((name) => !process.env[name]);
  if (missing.length > 0) throw new Error(`${missing.join(', ')} not set`);
  const required = (name: (typeof SETTINGS)[number]) => process.env[name]!;
  const attempt = async (what: string, run: () => Promise<unknown>) => {
    try {
      await run();
      log.push(what);
    } catch (error) {
      failures.push(
        `${what}: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  };

  const db = createClient({
    url: required('TURSO_DATABASE_URL'),
    authToken: process.env.TURSO_AUTH_TOKEN
  });
  try {
    const shows = await rows<{ id: string; slug: string; owner_id: string }>(
      db,
      'select id, slug, owner_id from show where slug like ? and created_at < ?',
      [`${prefix}%`, cutoff]
    );
    // A user goes only with all of its shows: deleting it cascades to them,
    // and a show made after the cutoff (sign-in comes first) must stay.
    const users = await rows<{ id: string; email: string }>(
      db,
      `select id, email from user where email like ? and created_at < ?
       and not exists (select 1 from show where show.owner_id = user.id
         and not (show.slug like ? and show.created_at < ?))`,
      [`delivered+${prefix}%`, cutoff, `${prefix}%`, cutoff]
    );
    // Shows the sweep leaves: a project of theirs is theirs, however old.
    const selected = new Set(shows.map((show) => show.id));
    const staying = new Set(
      (
        await rows<{ id: string; slug: string }>(
          db,
          'select id, slug from show where slug like ?',
          [`${prefix}%`]
        )
      )
        .filter((show) => !selected.has(show.id))
        .map((show) => `starpod-${show.slug}`)
    );
    // A show whose project or photos could not be deleted keeps its row, and
    // so its slug and the record of where its photos are, for the next sweep.
    const keptShows = new Set<string>();
    const failedWhile = async (run: () => Promise<void>) => {
      const before = failures.length;
      await run();
      return failures.length > before;
    };

    // Vercel: the shows' projects (their deployments and domains go with
    // them). The DNS records the domain spec made go last, below.
    const teamId = required('VERCEL_TEAM_ID');
    const vercel = new Vercel({ bearerToken: required('VERCEL_TOKEN') });
    // Collected first, then deleted, so deleting can't shift the pages.
    const projects: { id: string; name: string; createdAt?: number }[] = [];
    const unlisted = await failedWhile(() =>
      listing('Vercel projects', async () => {
        // Vercel pages this list one of two ways: a timestamp, which asks for
        // what is older (`until`), or a continuation token (`from`).
        let page: { from?: string; until?: number } = {};
        do {
          const found = await vercel.projects.getProjects({
            teamId,
            search: `starpod-${prefix}`,
            limit: '100',
            ...page
          });
          if (Array.isArray(found)) {
            projects.push(...found);
            break;
          }
          projects.push(...found.projects);
          const next = found.pagination?.next;
          page =
            typeof next === 'number'
              ? { until: next }
              : typeof next === 'string'
                ? { from: next }
                : {};
        } while (page.from !== undefined || page.until !== undefined);
      })
    );
    // Unlisted, every show may still have a project: keep them all.
    if (unlisted) for (const show of shows) keptShows.add(show.id);
    for (const project of projects) {
      if (
        !project.name.startsWith(`starpod-${prefix}`) ||
        staying.has(project.name)
      )
        continue;
      const owner = shows.find(
        (show) => `starpod-${show.slug}` === project.name
      );
      // Onboarding saves the show before it makes the project, so the cutoff
      // can fall between them: a project too new to delete keeps its show.
      const gone =
        aged(project.createdAt) &&
        !(await failedWhile(() =>
          attempt(`Vercel project ${project.name}`, () =>
            vercel.projects.deleteProject({ idOrName: project.id, teamId })
          )
        ));
      if (!gone && owner) keptShows.add(owner.id);
    }
    // Blob: people's photos and sponsors' logos are stored under
    // photos/people/<show id>/ and photos/logos/<show id>/, and only the
    // selected shows' folders are touched. A photo too new to delete, or
    // one that could not be listed or deleted, keeps its show, which is the
    // only record of where the photo is.
    const token = required('BLOB_READ_WRITE_TOKEN');
    for (const blobPrefix of shows.flatMap(({ id }) => [
      `photos/people/${id}/`,
      `photos/logos/${id}/`
    ])) {
      const show = blobPrefix.split('/')[2]!;
      let newer = false;
      const failed = await failedWhile(() =>
        listing(`Blob objects under ${blobPrefix}`, async () => {
          let cursor: string | undefined;
          do {
            const page = await list({ prefix: blobPrefix, cursor, token });
            const old = page.blobs
              .filter((blob) => blob.uploadedAt.getTime() < cutoff)
              .map((blob) => blob.url);
            if (old.length < page.blobs.length) newer = true;
            if (old.length > 0) {
              await attempt(
                `${old.length} Blob object(s) under ${blobPrefix}`,
                () => del(old, { token })
              );
            }
            cursor = page.hasMore ? page.cursor : undefined;
          } while (cursor);
        })
      );
      if (failed || newer) keptShows.add(show);
    }

    // Polar's sandbox, never production: end each tagged customer's
    // subscriptions, then delete the customer. The user's email is the only
    // way back to its customers, so a user whose Polar cleanup failed keeps
    // its row for the next sweep to retry.
    const polar = createPolar({
      accessToken: required('POLAR_ACCESS_TOKEN'),
      environment: 'sandbox'
    });
    const kept = new Set<string>();
    for (const { id, email } of users) {
      const failed = failures.length;
      // Billing is held to the cutoff too: checkout can finish after the user
      // and show were made. A customer or subscription too new to delete keeps
      // the user, the only way back to it.
      let younger = false;
      const old = (createdAt: string) => Date.parse(createdAt) < cutoff;
      await attempt(`Polar customers of ${email}`, async () => {
        for (const customer of (
          await polar.customers.list({ email, limit: 100 })
        ).items) {
          if (!old(customer.created_at)) {
            younger = true;
            continue;
          }
          // Every subscription deleting the customer would end, past due and
          // paused included, not just the active ones.
          const { items: listed } = await polar.subscriptions.list({
            customer_id: customer.id,
            limit: 100
          });
          const subscriptions = listed.filter(
            (subscription) =>
              !['canceled', 'incomplete_expired'].includes(subscription.status)
          );
          for (const subscription of subscriptions) {
            if (!old(subscription.created_at)) {
              younger = true;
              continue;
            }
            await attempt(
              `Polar subscription ${subscription.id} (${email})`,
              () => polar.subscriptions.revoke(subscription.id)
            );
          }
          if (younger) continue;
          await attempt(`Polar customer ${customer.id} (${email})`, () =>
            polar.customers.delete(customer.id)
          );
        }
      });
      if (younger || failures.length > failed) kept.add(id);
      // Younger billing names the user's shows by ID: they stay with it.
      if (younger)
        for (const show of shows)
          if (show.owner_id === id) keptShows.add(show.id);
    }

    // DNS after everything else has decided which shows stay: a kept show's
    // domain keeps the record that routes it.
    const keptDomains = new Set(
      keptShows.size === 0
        ? []
        : (
            await rows<{ name: string }>(
              db,
              `select name from domain where show_id in (${[...keptShows].map(() => '?').join(', ')})`,
              [...keptShows]
            )
          ).map((row) => row.name)
    );
    const domain = required('STAGING_DOMAIN');
    await listing(`DNS records of ${domain}`, async () => {
      let until: string | undefined;
      do {
        const page = await vercel.dns.getRecords({
          domain,
          teamId,
          limit: '100',
          until
        });
        if (typeof page !== 'object') break;
        for (const record of page.records) {
          if (
            record.name.startsWith(prefix) &&
            aged(record.createdAt) &&
            !keptDomains.has(`${record.name}.${domain}`)
          ) {
            await attempt(`DNS record ${record.name}.${domain}`, () =>
              vercel.dns.removeRecord({ domain, recordId: record.id, teamId })
            );
          }
        }
        // Vercel pages back in time: the next page is everything until `next`.
        const next = 'pagination' in page ? page.pagination.next : null;
        until = next === null ? undefined : String(next);
      } while (until);
    });

    // The database last, once nothing above needs to look a row up.
    const showIds = shows
      .map((show) => show.id)
      .filter((id) => !keptShows.has(id));
    for (const show of shows)
      if (keptShows.has(show.id)) kept.add(show.owner_id);
    const userIds = users.map((user) => user.id).filter((id) => !kept.has(id));
    await attempt(
      `${showIds.length} show(s) and ${userIds.length} user(s) in Turso`,
      () =>
        db.batch(
          [
            ...inList('delete from domain where show_id in', showIds),
            ...inList('delete from deployment where show_id in', showIds),
            ...inList('delete from show where id in', showIds),
            // A user who made another show since it was selected stays.
            ...inList(
              'delete from session where not exists (select 1 from show where show.owner_id = session.user_id) and user_id in',
              userIds
            ),
            ...inList(
              'delete from account where not exists (select 1 from show where show.owner_id = account.user_id) and user_id in',
              userIds
            ),
            ...inList(
              'delete from user where not exists (select 1 from show where show.owner_id = user.id) and id in',
              userIds
            )
          ],
          'write'
        )
    );
  } finally {
    db.close();
  }

  if (failures.length > 0) {
    throw new Error(
      `Cleaned up:\n  ${log.join('\n  ')}\nCould not clean up:\n  ${failures.join('\n  ')}`
    );
  }
  return log;
}

async function rows<T>(
  db: Client,
  sql: string,
  args: (string | number)[]
): Promise<T[]> {
  // created_at is in milliseconds; Infinity is not a value SQLite takes.
  const bound = args.map((arg) =>
    arg === Infinity ? Number.MAX_SAFE_INTEGER : arg
  );
  return (await db.execute({ sql, args: bound })).rows as unknown as T[];
}

const inList = (statement: string, ids: string[]) =>
  ids.length === 0
    ? []
    : [{ sql: `${statement} (${ids.map(() => '?').join(', ')})`, args: ids }];
