/**
 * `tursoCast()`'s entrypoint: the cast from the database's tables, where
 * episodes are keyed by slug. Without a database URL it warns and gives an
 * empty cast. A database it can't read in three tries fails the build, so a
 * rebuild during an outage can't replace the live site with one that has no
 * guests or sponsors.
 */
import type { Cast, CastLoader } from 'starpod/cast';

import { createDb } from './db';
import { HostOrGuest, Person, Sponsor, SponsorForEpisode } from './schema';

const EMPTY: Cast = {
  people: [],
  appearances: [],
  sponsors: [],
  sponsorships: []
};

// A brief outage shouldn't fail a build, nor a connection that never answers
// hang it.
const ATTEMPTS = 3;
const RETRY_MS = 3000;
const ANSWER_MS = 15_000;

/**
 * The innermost message: Drizzle's own only repeats the query. An
 * AggregateError, as a refused connection is, has only a code.
 */
function reason(error: unknown): string {
  let inner = error;
  while (inner instanceof Error && inner.cause) inner = inner.cause;
  if (!(inner instanceof Error)) return String(inner);
  return inner.message || (inner as { code?: string }).code || inner.name;
}

async function readCast(url: string, authToken?: string): Promise<Cast> {
  const giveUp = new AbortController();
  const db = createDb(url, authToken, giveUp.signal);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const silence = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`no answer in ${ANSWER_MS / 1000} seconds`)),
      ANSWER_MS
    );
  });
  try {
    // One batch is one transaction, so every table is read from the same
    // snapshot: a build overlapping a seed never sees an appearance or a
    // sponsorship without its person or sponsor.
    const batch = db.batch([
      db
        .select({ id: Person.id, name: Person.name, img: Person.img })
        .from(Person),
      db
        .select({
          episode: HostOrGuest.episodeSlug,
          personId: HostOrGuest.personId,
          isHost: HostOrGuest.isHost
        })
        .from(HostOrGuest),
      db
        .select({
          id: Sponsor.id,
          name: Sponsor.name,
          url: Sponsor.url,
          img: Sponsor.img
        })
        .from(Sponsor),
      db
        .select({
          episode: SponsorForEpisode.episodeSlug,
          sponsorId: SponsorForEpisode.sponsorId,
          url: SponsorForEpisode.url
        })
        .from(SponsorForEpisode)
        .orderBy(SponsorForEpisode.episodeSlug, SponsorForEpisode.sponsorId)
    ]);
    const [people, appearances, sponsors, sponsorships] = await Promise.race([
      batch,
      silence
    ]);
    return { people, appearances, sponsors, sponsorships };
  } finally {
    clearTimeout(timer);
    giveUp.abort();
    db.$client.close();
  }
}

const loadTursoCast: CastLoader = async () => {
  // Inside the build, Astro gives import.meta.env the site's .env.
  const url = import.meta.env.ASTRO_DB_REMOTE_URL;
  const authToken = import.meta.env.ASTRO_DB_APP_TOKEN;
  if (!url) {
    console.warn(
      '[starpod] ASTRO_DB_REMOTE_URL is not set, so the Turso cast is empty; people come from the feed alone.'
    );
    return EMPTY;
  }
  for (let attempt = 1; ; attempt++) {
    try {
      return await readCast(url, authToken);
    } catch (error) {
      if (attempt < ATTEMPTS) {
        console.warn(
          `[starpod] Could not read the Turso database (${reason(error)}); trying again in ${RETRY_MS / 1000} seconds.`
        );
        await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
        continue;
      }
      throw new Error(
        `[starpod] Could not read guests and sponsors from the Turso database at ASTRO_DB_REMOTE_URL: ${reason(error)}\n` +
          'The build stops here so your live site keeps them. Check the database, its token and its tables, then build again. To build without it, unset ASTRO_DB_REMOTE_URL.',
        { cause: error }
      );
    }
  }
};

export default loadTursoCast;
