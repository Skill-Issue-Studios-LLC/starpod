// Deletes what staging runs created. Everything a run makes carries its tag,
// `stg-<run id>-`: show slugs (so Vercel projects are `starpod-stg-…`),
// DNS record names and sign-in addresses
// (`delivered+stg-…@resend.dev`). The global teardown cleans one run's tag;
// `pnpm staging:clean` cleans every `stg-` leftover older than a day.
import { createClient, type Client } from '@libsql/client';
import { del, list } from '@vercel/blob';
import { Vercel } from '@vercel/sdk';
import { createPolar } from '@polar-sh/sdk/2027-01';

export type Sweep = {
  /** `stg-<run id>-` for one run, `stg-` for every run. */
  prefix: string;
  /** Only what was created before this; everything with the prefix when absent. */
  before?: Date;
};

/** What a sweep reads: the only settings it checks before deleting. */
export const SETTINGS = [
  'TURSO_DATABASE_URL',
  'VERCEL_TEAM_ID',
  'VERCEL_TOKEN',
  'STAGING_DOMAIN',
  'BLOB_READ_WRITE_TOKEN',
  'POLAR_ACCESS_TOKEN'
] as const;

type ProjectPage<P> = P[] | { projects: P[]; pagination?: { next?: number | string | null } | null };

/**
 * Every project of a Vercel listing. Vercel pages it one of two ways: a
 * timestamp, which asks for what is older (`until`), or a continuation
 * token (`from`).
 */
export async function everyProject<P>(
  get: (page: { from?: string; until?: number }) => Promise<ProjectPage<P>>
): Promise<P[]> {
  const projects: P[] = [];
  let page: { from?: string; until?: number } = {};
  do {
    const found = await get(page);
    if (Array.isArray(found)) return [...projects, ...found];
    projects.push(...found.projects);
    const next = found.pagination?.next;
    page = typeof next === 'number' ? { until: next } : typeof next === 'string' ? { from: next } : {};
  } while (page.from !== undefined || page.until !== undefined);
  return projects;
}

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
      // The fixtures' own inboxes only: a staging account that merely
      // starts the same way is someone's.
      [`delivered+${prefix}%@resend.dev`, cutoff, `${prefix}%`, cutoff]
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
    const failedWhile = async (run: () => Promise<void>) => {
      const before = failures.length;
      await run();
      return failures.length > before;
    };

    // In three passes. Look: list every provider, deleting nothing. Decide:
    // the shows that stay, because something of theirs is too new or could
    // not be listed, and the users that stay with them. Delete: only what
    // belongs to neither. A show that stays keeps its row, its slug and the
    // record of where its photos are, so nothing of it is deleted early.
    // The user is the unit: billing is the user's and names its shows by
    // ID, so a user and all its shows stay or go together.
    const keptShows = new Set<string>();
    const keptUsers = new Set<string>();
    const keepUser = (id: string) => {
      keptUsers.add(id);
      for (const show of shows)
        if (show.owner_id === id) keptShows.add(show.id);
    };
    const keepShow = (id: string) => {
      const owner = shows.find((show) => show.id === id)?.owner_id;
      if (owner) keepUser(owner);
    };
    // A show whose owner stays for a show the sweep leaves: its billing is
    // never looked at, so it stays too.
    const sweptUsers = new Set(users.map((user) => user.id));
    for (const show of shows)
      if (!sweptUsers.has(show.owner_id)) keepUser(show.owner_id);

    // Look: Vercel projects. Collected whole, so deleting can't shift pages.
    const teamId = required('VERCEL_TEAM_ID');
    const vercel = new Vercel({ bearerToken: required('VERCEL_TOKEN') });
    const projects: { id: string; name: string; createdAt?: number }[] = [];
    const unlisted = await failedWhile(() =>
      listing('Vercel projects', async () => {
        projects.push(
          ...(await everyProject<(typeof projects)[number]>(async (page) => {
            const found = await vercel.projects.getProjects({ teamId, search: `starpod-${prefix}`, limit: '100', ...page });
            return Array.isArray(found) ? found : { projects: found.projects, pagination: found.pagination };
          }))
        );
      })
    );
    const ownerOf = (project: { name: string }) =>
      shows.find((show) => `starpod-${show.slug}` === project.name);
    // Projects of shows the sweep leaves are theirs, however old.
    const ours = projects.filter(
      (project) =>
        project.name.startsWith(`starpod-${prefix}`) &&
        !staying.has(project.name)
    );
    // Unlisted, every show may still have a project. Onboarding saves the
    // show before its project, so the cutoff can fall between them.
    if (unlisted) for (const show of shows) keepShow(show.id);
    for (const project of ours) {
      const owner = ownerOf(project);
      if (owner && !aged(project.createdAt)) keepShow(owner.id);
    }

    // Look: Blob. People's photos and sponsors' logos are stored under
    // photos/people/<show id>/ and photos/logos/<show id>/; only the
    // selected shows' folders are touched.
    const token = required('BLOB_READ_WRITE_TOKEN');
    const media = new Map<string, string[]>();
    for (const { id } of shows) {
      const urls: string[] = [];
      const failed = await failedWhile(async () => {
        for (const blobPrefix of [
          `photos/people/${id}/`,
          `photos/logos/${id}/`
        ]) {
          await listing(`Blob objects under ${blobPrefix}`, async () => {
            let cursor: string | undefined;
            do {
              const page = await list({ prefix: blobPrefix, cursor, token });
              for (const blob of page.blobs) {
                if (blob.uploadedAt.getTime() < cutoff) urls.push(blob.url);
                else keepShow(id);
              }
              cursor = page.hasMore ? page.cursor : undefined;
            } while (cursor);
          });
        }
      });
      if (failed) keepShow(id);
      media.set(id, urls);
    }

    // Look: DNS. A record that routes a show's domain and is too new to
    // delete keeps the show; unlisted, every show with a domain stays.
    const domain = required('STAGING_DOMAIN');
    // The TXT record that proves a domain sits one label below it.
    const labelOf = (record: { name: string }) =>
      record.name.replace(/^_starpod\./, '');
    const domainOf = new Map(
      (
        await rows<{ name: string; show_id: string }>(
          db,
          'select name, show_id from domain',
          []
        )
      ).map((row) => [row.name, row.show_id])
    );
    const records: { id: string; name: string; createdAt?: number | null }[] =
      [];
    const dnsUnlisted = await failedWhile(() =>
      listing(`DNS records of ${domain}`, async () => {
        let until: string | undefined;
        do {
          const page = await vercel.dns.getRecords({
            domain,
            teamId,
            limit: '100',
            until
          });
          if (typeof page !== 'object') break;
          records.push(
            ...page.records.filter((record) => labelOf(record).startsWith(prefix))
          );
          // Vercel pages back in time: the next page is everything until `next`.
          const next = 'pagination' in page ? page.pagination.next : null;
          until = next === null ? undefined : String(next);
        } while (until);
      })
    );
    const showOfRecord = (record: { name: string }) =>
      domainOf.get(`${labelOf(record)}.${domain}`);
    if (dnsUnlisted) for (const id of domainOf.values()) keepShow(id);
    for (const record of records) {
      const show = showOfRecord(record);
      if (show && !aged(record.createdAt)) keepShow(show);
    }

    // Look: Polar's sandbox, never production. Every subscription deleting
    // a customer would end, past due and paused included, is held to the
    // cutoff like the customer: checkout can finish after the user and show
    // were made. The user's email is the only way back to its customers.
    const polar = createPolar({
      accessToken: required('POLAR_ACCESS_TOKEN'),
      environment: 'sandbox'
    });
    const old = (createdAt: string) => Date.parse(createdAt) < cutoff;
    const billing = new Map<
      string,
      { customers: string[]; subscriptions: string[] }
    >();
    for (const { id, email } of users) {
      const found = {
        customers: [] as string[],
        subscriptions: [] as string[]
      };
      const failed = await failedWhile(() =>
        listing(`Polar customers of ${email}`, async () => {
          // Every page of both, all read before anything is deleted.
          for await (const customer of polar.customers.iterList({
            email,
            limit: 100
          })) {
            if (!old(customer.created_at)) keepUser(id);
            for await (const subscription of polar.subscriptions.iterList({
              customer_id: customer.id,
              limit: 100
            })) {
              if (
                ['canceled', 'incomplete_expired'].includes(subscription.status)
              )
                continue;
              if (!old(subscription.created_at)) keepUser(id);
              found.subscriptions.push(subscription.id);
            }
            found.customers.push(customer.id);
          }
        })
      );
      if (failed) keepUser(id);
      billing.set(id, found);
    }

    // Delete, billing first: a user whose billing could not be ended keeps
    // its shows, so nothing of theirs goes after it.
    for (const { id, email } of users) {
      if (keptUsers.has(id)) continue;
      // A show made since the user was selected keeps the user, and the
      // database step below would keep it too: asked again just before
      // anything of theirs is deleted.
      // Unanswered, the user stays too, and the sweep goes on to the rest.
      let madeSince = true;
      try {
        const since = await db.execute({
          sql: 'select 1 from show where owner_id = ? and id not in (select value from json_each(?)) limit 1',
          args: [id, JSON.stringify(shows.map((show) => show.id))]
        });
        madeSince = since.rows.length > 0;
      } catch (error) {
        failures.push(`Shows ${email} made since: ${error instanceof Error ? error.message : String(error)}`);
      }
      if (madeSince) {
        keepUser(id);
        continue;
      }
      const { customers, subscriptions } = billing.get(id)!;
      const failed = await failedWhile(async () => {
        for (const subscription of subscriptions) {
          await attempt(`Polar subscription ${subscription} (${email})`, () =>
            polar.subscriptions.revoke(subscription)
          );
        }
        for (const customer of customers) {
          await attempt(`Polar customer ${customer} (${email})`, () =>
            polar.customers.delete(customer)
          );
        }
      });
      if (failed) keepUser(id);
    }
    // Then projects, a show's before its media: a show whose project stays
    // keeps its media too.
    for (const project of ours) {
      const owner = ownerOf(project);
      if (owner ? keptShows.has(owner.id) : !aged(project.createdAt)) continue;
      const failed = await failedWhile(() =>
        attempt(`Vercel project ${project.name}`, () =>
          vercel.projects.deleteProject({ idOrName: project.id, teamId })
        )
      );
      if (failed && owner) keepShow(owner.id);
    }
    for (const [id, urls] of media) {
      if (keptShows.has(id) || urls.length === 0) continue;
      const failed = await failedWhile(() =>
        attempt(`${urls.length} Blob object(s) of show ${id}`, () =>
          del(urls, { token })
        )
      );
      if (failed) keepShow(id);
    }

    // DNS last of the providers: a kept show's domain keeps its record.
    for (const record of records) {
      const show = showOfRecord(record);
      // A record routing a show the sweep didn't select is that show's.
      if (
        !aged(record.createdAt) ||
        (show && (keptShows.has(show) || !selected.has(show)))
      )
        continue;
      const failed = await failedWhile(() =>
        attempt(`DNS record ${record.name}.${domain}`, () =>
          vercel.dns.removeRecord({ domain, recordId: record.id, teamId })
        )
      );
      // Its row keeps the name claimed until a later sweep removes the record.
      if (failed && show) keepShow(show);
    }

    // The database last, once nothing above needs to look a row up.
    const showIds = shows
      .map((show) => show.id)
      .filter((id) => !keptShows.has(id));
    const userIds = users
      .map((user) => user.id)
      .filter((id) => !keptUsers.has(id));
    // Counted from what the batch removed, not what was selected: a user
    // who made another show since stays. Nothing selected, nothing to log.
    const showRows = inList('delete from show where id in', showIds);
    const userRows = inList(
      'delete from user where not exists (select 1 from show where show.owner_id = user.id) and id in',
      userIds
    );
    const statements = [
      ...inList('delete from domain where show_id in', showIds),
      ...inList('delete from deployment where show_id in', showIds),
      ...showRows,
      // A user who made another show since it was selected stays.
      ...inList(
        'delete from session where not exists (select 1 from show where show.owner_id = session.user_id) and user_id in',
        userIds
      ),
      ...inList(
        'delete from account where not exists (select 1 from show where show.owner_id = account.user_id) and user_id in',
        userIds
      ),
      ...userRows
    ];
    if (statements.length > 0) {
      try {
        const results = await db.batch(statements, 'write');
        const removed = (rows: typeof statements) =>
          rows.length === 0 ? 0 : results[statements.indexOf(rows[0])].rowsAffected;
        const goneShows = removed(showRows);
        const goneUsers = removed(userRows);
        if (goneShows + goneUsers > 0) log.push(`${goneShows} show(s) and ${goneUsers} user(s) in Turso`);
      } catch (error) {
        failures.push(`Shows and users in Turso: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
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
