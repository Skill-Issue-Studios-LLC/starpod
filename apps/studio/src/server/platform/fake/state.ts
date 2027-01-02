import { sql } from 'drizzle-orm';

import { readJson, updateJson } from './files';

// A Vercel preview can't write files, and its instances share none. There the
// fakes keep the same JSON in the previews' database, in a table of their own:
// production has no fakes, so its migrations don't make one.
const inDatabase = process.env.VERCEL_ENV === 'preview';

type Rows = Pick<typeof import('../../db').db, 'all' | 'run'>;

let opened: Promise<typeof import('../../db').db> | undefined;
const database = () =>
  (opened ??= (async () => {
    const { db } = await import('../../db');
    await db.run(sql`create table if not exists fake_state (name text primary key, json text not null)`);
    return db;
  })().catch((error: unknown) => {
    opened = undefined;
    throw error;
  }));

async function find<T>(rows: Rows, name: string, fallback: T): Promise<T> {
  const [row] = await rows.all<{ json: string }>(sql`select json from fake_state where name = ${name}`);
  return row ? (JSON.parse(row.json) as T) : fallback;
}

export async function readState<T>(name: string, fallback: T): Promise<T> {
  return inDatabase ? find(await database(), name, fallback) : readJson(name, fallback);
}

/** Nothing comes between the read and the write. `update` may throw, to change nothing. */
export async function updateState<T>(name: string, fallback: T, update: (value: T) => T): Promise<T> {
  if (!inDatabase) return updateJson(name, fallback, update);
  return (await database()).transaction(async (tx) => {
    const next = update(await find(tx, name, fallback));
    const json = JSON.stringify(next);
    await tx.run(sql`insert into fake_state (name, json) values (${name}, ${json}) on conflict (name) do update set json = ${json}`);
    return next;
  });
}
