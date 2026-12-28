// What scripts/import-cast.ts would change: a show's draft against a Starpod
// cast file. Pure, so it can be shown before anything is written.
import type { Cast } from 'starpod/cast';
import { matchNames, sameName } from 'starpod/src/lib/cast.ts';

import {
  castOf,
  type EpisodeId,
  type Person,
  type Role,
  type Sponsor,
  sponsorLinkOn,
  withHosting,
  withRole,
  withSponsored,
  withSponsorLink
} from '../src/server/cast';
import type { FeedEpisode } from '../src/server/feed';
import type { ImageKind } from '../src/server/images';
import type { Show, ShowSettings } from '../src/server/model';

export type SluggedEpisode = FeedEpisode & { slug: string };

export type Plan = {
  draft: ShowSettings;
  /** Pictures the file names for someone who has none. `id` is theirs in `draft`. */
  pictures: Array<{ kind: ImageKind; id: string; img: string }>;
  notes: string[];
};

/** A cast's role, or `off` when they are not on the episode; undefined when nothing says. */
type Said = Role | 'off' | undefined;

/** Hosting fewer episodes than this, net of ones missed, is guest hosting. */
const SHORTEST_RUN = 3;

/** The run of episodes that leaves the fewest exceptions to `said`, if they host one. */
function runOf(said: readonly Said[], ids: readonly EpisodeId[]): Person['hosting'] {
  let best = { score: SHORTEST_RUN - 1, start: -1, end: -1 };
  let score = 0;
  let start = 0;
  said.forEach((role, i) => {
    if (role === 'off') score--;
    if (role !== 'host') return;
    if (score <= 0) [score, start] = [0, i];
    score++;
    if (score > best.score || (score === best.score && start === best.start)) best = { score, start, end: i };
  });
  if (best.start < 0) return undefined;
  return {
    ...(said.slice(0, best.start).some(Boolean) && { from: ids[best.start] }),
    ...(said.slice(best.end + 1).some(Boolean) && { until: ids[best.end] })
  };
}

/** Which of the show's entries each of the file's is: by id, else by a name surely theirs. */
function pairUp<T extends { id: string; name: string }>(
  file: ReadonlyArray<{ id: string; name: string }>,
  mine: readonly T[]
): Map<string, T> {
  const pairs = new Map(file.flatMap(({ id }) => mine.filter((m) => m.id === id).map((m) => [id, m] as const)));
  const paired = new Set([...pairs.values()]);
  const unpaired = file.filter(({ id }) => !pairs.has(id));
  const names = matchNames(
    unpaired.map(({ name }) => name),
    mine.filter((m) => !paired.has(m)).map(({ name }) => name)
  );
  for (const { id, name } of unpaired) {
    const match = mine.find((m) => !paired.has(m) && m.name === names.get(name));
    if (!match) continue;
    pairs.set(id, match);
    paired.add(match);
  }
  return pairs;
}

/** The show's entries, changed ones in place, then the new ones. */
const merge = <T>(mine: readonly T[], pairs: ReadonlyMap<string, T>, next: ReadonlyMap<string, T>): T[] => {
  const idOf = new Map([...pairs].map(([id, entry]) => [entry, id]));
  return [
    ...mine.map((entry) => next.get(idOf.get(entry) ?? '') ?? entry),
    ...[...next].filter(([id]) => !pairs.has(id)).map(([, entry]) => entry)
  ];
};

/**
 * The show's draft with the cast file's people and sponsors in it. An episode
 * the file lists gets exactly the people it lists. On any other, a run is held
 * to the feed's own tags, as a Starpod site with this cast would show it. What
 * the show already says about a person or sponsor stays, and nobody is removed.
 * `episodes` are oldest first.
 */
export function planImport(
  { draft, published }: Pick<Show, 'draft' | 'published'>,
  cast: Cast,
  episodes: readonly SluggedEpisode[]
): Plan {
  const notes: string[] = [];
  const pictures: Plan['pictures'] = [];
  const ids = episodes.map(({ id }) => id);
  const bySlug = new Map(episodes.map(({ id, slug }) => [slug, id]));
  const known = new Set(ids);
  const idOf = (key: string) => (known.has(key) ? key : bySlug.get(key.normalize()));

  const unplaced = new Map<string, string[]>();
  const place = (key: string, who: string) => {
    const id = idOf(key);
    if (id === undefined) unplaced.set(key, [...(unplaced.get(key) ?? []), who]);
    return id;
  };
  for (const [kind, rows, entries] of [
    ['person', cast.appearances.map((a) => a.personId), cast.people],
    ['sponsor', cast.sponsorships.map((s) => s.sponsorId), cast.sponsors]
  ] as const) {
    const has = new Set(entries.map(({ id }) => id));
    for (const id of new Set(rows)) if (!has.has(id)) notes.push(`The file has rows for a ${kind} it doesn’t have: ${id}`);
  }

  const listed = new Map<EpisodeId, Map<string, Role>>();
  for (const { episode, personId, isHost } of cast.appearances) {
    const id = place(episode, personId);
    if (id === undefined) continue;
    const on = listed.get(id) ?? new Map<string, Role>();
    if (!on.has(personId)) on.set(personId, isHost ? 'host' : 'guest');
    listed.set(id, on);
  }

  const people = new Map<string, Person>();
  const samePeople = pairUp(cast.people, draft.people);
  for (const entry of cast.people) {
    const mine = samePeople.get(entry.id);
    if (mine && mine.name !== entry.name) notes.push(`${entry.name} in the file is ${mine.name} here, and keeps that name`);
    // The id is in their page's address, so one that is live stays.
    const live = mine && published?.people.some(({ id }) => id === mine.id);
    const base: Person = {
      name: entry.name,
      photo: null,
      exceptions: {},
      ...mine,
      id: live ? mine.id : entry.id,
      bio: mine?.bio || entry.bio || '',
      website: mine?.website || entry.url || undefined
    };
    const tagged = ({ people }: FeedEpisode): Said => {
      const tag = people.find(({ name }) => sameName(name, base.name));
      return tag ? (tag.role === 'host' ? 'host' : 'guest') : 'off';
    };
    const said = episodes.map((episode): Said => {
      const on = listed.get(episode.id);
      if (on) return on.get(entry.id) ?? 'off';
      const chosen = Object.hasOwn(base.exceptions, episode.id);
      return chosen || !episode.people.length ? undefined : tagged(episode);
    });
    /** The episodes where the site would show them otherwise, by what the cast says. */
    const wrong = (person: Person) => {
      const roles = castOf([person], ids);
      return Object.groupBy(
        episodes.flatMap((episode, i) => {
          const role = roles.get(episode.id)?.[0]?.role ?? (person.exceptions[episode.id] ? 'off' : tagged(episode));
          return said[i] && role !== said[i] ? [{ id: episode.id, role: said[i] }] : [];
        }),
        ({ role }) => role
      );
    };
    let person = base;
    if (Object.keys(wrong(person)).length) {
      person = withHosting(person, ids, runOf(said, ids));
      for (const [role, on] of Object.entries(wrong(person))) {
        person = withRole(person, ids, on.map(({ id }) => id), role === 'off' ? null : (role as Role));
      }
    }
    if (!person.photo && entry.img) pictures.push({ kind: 'photo', id: person.id, img: entry.img });
    people.set(entry.id, person);
  }

  const sponsors = new Map<string, Sponsor>();
  const sameSponsors = pairUp(cast.sponsors, draft.sponsors);
  for (const entry of cast.sponsors) {
    const mine = sameSponsors.get(entry.id);
    if (mine && mine.name !== entry.name) notes.push(`${entry.name} in the file is ${mine.name} here, and keeps that name`);
    if (mine?.url && mine.url !== entry.url) notes.push(`${mine.name} keeps its link, ${mine.url}; the file has ${entry.url}`);
    const live = mine && published?.sponsors.some(({ id }) => id === mine.id);
    let sponsor: Sponsor = {
      name: entry.name,
      logo: null,
      episodes: [],
      ...mine,
      id: live ? mine.id : entry.id,
      url: mine?.url || entry.url
    };
    for (const { episode, sponsorId, url } of cast.sponsorships) {
      if (sponsorId !== entry.id) continue;
      const id = place(episode, sponsorId);
      if (id === undefined) continue;
      if (!sponsor.episodes.includes(id)) sponsor = withSponsored(sponsor, id, true);
      if (url && url !== sponsor.url && !sponsorLinkOn(sponsor, id)) sponsor = withSponsorLink(sponsor, id, url);
    }
    if (!sponsor.logo && entry.img) pictures.push({ kind: 'logo', id: sponsor.id, img: entry.img });
    sponsors.set(entry.id, sponsor);
  }

  for (const [key, who] of unplaced) notes.push(`No episode in the feed for ${key}: ${who.join(', ')}`);
  return {
    draft: {
      ...draft,
      people: merge(draft.people, samePeople, people),
      sponsors: merge(draft.sponsors, sameSponsors, sponsors)
    },
    pictures,
    notes
  };
}
