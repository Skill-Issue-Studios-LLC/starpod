import 'dotenv/config';

import { sql } from 'drizzle-orm';

import { createDb } from '@starpod/turso/db';
import {
  Episode,
  HostOrGuest,
  Person,
  Sponsor,
  SponsorForEpisode
} from '@starpod/turso/schema';
import { getAllEpisodes } from 'starpod/src/lib/rss';
import { reason } from 'starpod/src/utils/reason';

import starpodConfig from '../starpod.config';
import people from './data/people';
import peoplePerEpisode from './data/people-per-episode';
import sponsors from './data/sponsors';
import sponsorsPerEpisode from './data/sponsors-per-episode';

const url = process.env.ASTRO_DB_REMOTE_URL ?? '';
if (!/^(libsql|https?|wss?|file):/i.test(url)) {
  console.error(
    `✖ ASTRO_DB_REMOTE_URL ${url ? 'is not a database address' : 'is not set'}.\n` +
      '  Set it in .env, e.g. libsql://your-db.turso.io or file:local.db, then run pnpm db:seed again.'
  );
  process.exit(1);
}

async function seed() {
  const db = createDb(url, process.env.ASTRO_DB_APP_TOKEN);

  await db
    .insert(Person)
    .values(people as any)
    .onConflictDoUpdate({
      target: Person.id,
      set: { name: sql`excluded.name`, img: sql`excluded.img` }
    });

  await db
    .insert(Sponsor)
    .values(sponsors)
    .onConflictDoUpdate({
      target: Sponsor.id,
      set: {
        name: sql`excluded.name`,
        img: sql`excluded.img`,
        url: sql`excluded.url`
      }
    });

  const allEpisodes = await getAllEpisodes(starpodConfig);
  const episodes = allEpisodes.map((episode) => {
    return {
      episodeSlug: episode.episodeSlug
    };
  });

  await db.insert(Episode).values(episodes).onConflictDoNothing();

  const hostsOrGuestsToInsert = [];
  const sponsorsForEpisodesToInsert = [];
  for (let episode of episodes) {
    if (peoplePerEpisode[episode.episodeSlug]?.length) {
      for (let person of peoplePerEpisode[episode.episodeSlug]) {
        hostsOrGuestsToInsert.push({
          episodeSlug: episode.episodeSlug,
          isHost:
            person.host !== undefined
              ? Boolean(person.host)
              : ['argyleink', 'chuckcarpenter', 'robbiethewagner'].includes(
                  person.id
                ),
          personId: person.id
        });
      }
    }

    if (sponsorsPerEpisode[episode.episodeSlug]?.length) {
      for (let sponsor of sponsorsPerEpisode[episode.episodeSlug]) {
        sponsorsForEpisodesToInsert.push({
          episodeSlug: episode.episodeSlug,
          sponsorId: sponsor.id,
          url: sponsor.url ?? null
        });
      }
    }
  }

  await db
    .insert(HostOrGuest)
    .values(hostsOrGuestsToInsert)
    .onConflictDoNothing();

  await db
    .insert(SponsorForEpisode)
    .values(sponsorsForEpisodesToInsert)
    .onConflictDoUpdate({
      target: [SponsorForEpisode.episodeSlug, SponsorForEpisode.sponsorId],
      set: { url: sql`excluded.url` }
    });

  console.log('Seed complete!');
}

seed().catch((err) => {
  // Starpod's own errors, as when the feed is down, already say what to do.
  if (err.message.startsWith('[starpod]')) {
    console.error(`✖ Seed failed. ${err.message}`);
    process.exit(1);
  }
  const why = reason(err);
  console.error(`✖ Seed failed: ${why}`);
  console.error(
    /no such table|has no column/.test(why)
      ? '  The database is missing tables or columns. Run pnpm db:push, then pnpm db:seed again.'
      : /FOREIGN KEY/.test(why)
        ? "  An episode in db/data has a person or sponsor that people.ts or sponsors.ts there doesn't list. Add them, then run pnpm db:seed again."
        : '  Check ASTRO_DB_REMOTE_URL and ASTRO_DB_APP_TOKEN in .env, then run pnpm db:seed again.'
  );
  process.exit(1);
});
