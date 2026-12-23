/**
 * Everyone's own page, /people/<slug>: who has one, its address, and what it
 * says. A person is an id, as `peopleBySlug` gives them. Server-only.
 */
import { createHash } from 'node:crypto';

import { matchNames, personFact } from './cast';
import { getEpisodeCues } from './episode-cues';
import { configuredHost, peopleBySlug, photoOf } from './people';
import { getAllEpisodes, type Episode } from './rss';
import { talkOf, type Talk } from './talk';

export interface PersonLink {
  href: string;
  label: string;
}

export interface PersonPage {
  id: string;
  slug: string;
  name: string;
  img: string | null;
  bio?: string;
  links: Array<PersonLink>;
  /** Whether they hosted most of their episodes. */
  host: boolean;
  /** Every episode they are on, newest first. */
  episodes: Array<Episode>;
}

/**
 * The last part of a person's address. It depends on their id alone, so no
 * one else joining the show can move it. An id that is safe in a URL is used
 * as it is; any other keeps what is safe and adds a hash of the whole id,
 * which keeps "j.doe" and "j/doe" apart.
 */
export function personSlug(id: string): string {
  if (/^[\p{L}\p{N}][\p{L}\p{N}\p{M}_-]*$/u.test(id) && id === id.normalize('NFC')) {
    return id;
  }
  const safe = id
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, '-')
    .replace(/^[-\p{M}]+|-+$/gu, '');
  const hash = createHash('sha256').update(id).digest('hex').slice(0, 8);
  return safe ? `${safe}-${hash}` : hash;
}

/** A web address as a link labeled by where it goes; undefined for anything else. */
export function personLink(href: string | null | undefined): PersonLink | undefined {
  if (!href || !URL.canParse(href)) {
    return undefined;
  }
  const { hostname, protocol } = new URL(href);
  if (protocol !== 'https:' && protocol !== 'http:') {
    return undefined;
  }
  const site = hostname.replace(/^www\./, '');
  const known: Record<string, string> = {
    'github.com': 'GitHub',
    'twitter.com': 'Twitter',
    'x.com': 'Twitter'
  };
  return { href, label: known[site] ?? site };
}

/** The same address, however it is written: no scheme, www or last slash. */
const sameAddress = (href: string) =>
  href.toLowerCase().replace(/^https?:\/\/(?:www\.)?|\/+$/g, '');

async function gather(): Promise<Map<string, PersonPage>> {
  const [bySlug, episodes] = await Promise.all([
    peopleBySlug(),
    getAllEpisodes()
  ]);
  interface Gathered {
    bio?: string | null;
    episodes: Set<Episode>;
    hosted: number;
    img: string | null;
    name: string;
    urls: Map<string, PersonLink>;
  }
  const everyone = new Map<string, Gathered>();
  // Newest first, so their latest name, photo and bio are the ones used.
  for (const episode of [...episodes].sort((a, b) => b.published - a.published)) {
    for (const { bio, id, img, isHost, name, url } of bySlug.get(episode.episodeSlug) ?? []) {
      const person: Gathered = everyone.get(id) ?? {
        episodes: new Set(),
        hosted: 0,
        img: null,
        name,
        urls: new Map()
      };
      everyone.set(id, person);
      if (!person.episodes.has(episode)) {
        person.episodes.add(episode);
        person.hosted += isHost ? 1 : 0;
      }
      person.img ??= img;
      person.bio ??= bio;
      const link = personLink(url);
      if (link && !person.urls.has(sameAddress(link.href))) {
        person.urls.set(sameAddress(link.href), link);
      }
    }
  }

  const pages = await Promise.all(
    [...everyone].map(async ([id, person]) => {
      const host = await configuredHost(person.name);
      // One name with two addresses may be two people, and the feed can't
      // say: neither address is used.
      const own = [...person.urls.values()];
      if (own.length > 1) {
        console.warn(
          `[starpod] ${person.name} has more than one link across episodes (${own.map(({ href }) => href).join(', ')}), so their page shows none of them. List them in the cast with a url, or as two people if they are.`
        );
      }
      const links = new Map(
        [
          personLink(host?.website),
          personLink(host?.twitter),
          personLink(host?.github),
          own.length === 1 ? own[0] : undefined
        ].flatMap((link) => (link ? [[sameAddress(link.href), link] as const] : []))
      );
      const page: PersonPage = {
        id,
        slug: personSlug(id),
        name: person.name,
        img: person.img ?? host?.img ?? null,
        bio: person.bio || host?.bio || undefined,
        links: [...links.values()],
        host: person.hosted * 2 > person.episodes.size,
        episodes: [...person.episodes]
      };
      const earned =
        page.episodes.length > 1 ||
        page.links.length > 0 ||
        Boolean(page.bio) ||
        Boolean(await photoOf(page.img));
      return earned ? [[id, page] as const] : [];
    })
  );
  return new Map(pages.flat());
}

let pages: Promise<Map<string, PersonPage>> | undefined;

/**
 * Everyone with a page, by id. Someone on a single episode with no photo,
 * link or bio has none: it could only repeat that episode's own page.
 * Gathered once.
 */
export function personPages(): Promise<Map<string, PersonPage>> {
  return (pages ??= gather());
}

/**
 * Where a person's name leads: their page, or the archive filtered to them
 * when they have none.
 */
export async function personHrefs(): Promise<(id: string) => string> {
  const pages = await personPages();
  return (id) => {
    const page = pages.get(id);
    return page ? `/people/${page.slug}` : `/#guest=${encodeURIComponent(id)}`;
  };
}

// Each episode's speakers, read once for everyone on it.
const talks = new Map<string, Promise<Map<string, Talk>>>();

function talkOn(episode: Episode) {
  const slug = episode.episodeSlug;
  if (!talks.has(slug)) {
    talks.set(slug, getEpisodeCues(episode).then((cues) => talkOf(cues ?? [])));
  }
  return talks.get(slug)!;
}

/**
 * When a guest is first heard on an episode, in seconds; undefined when its
 * transcript has no times or doesn't surely name them, and for a host, who is
 * heard from the start.
 */
export async function firstHeard(
  { host, id }: PersonPage,
  episode: Episode
): Promise<number | undefined> {
  if (host) {
    return undefined;
  }
  const [talk, people] = await Promise.all([talkOn(episode), peopleBySlug()]);
  const cast = people.get(episode.episodeSlug) ?? [];
  const name = cast.find((person) => person.id === id)?.name;
  // Someone else on it by the same name could be the one speaking.
  if (!name || cast.some((person) => person.name === name && person.id !== id)) {
    return undefined;
  }
  const speaker = matchNames(
    cast.map((person) => person.name),
    [...talk.keys()],
    { surnames: true }
  ).get(name);
  return speaker === undefined ? undefined : talk.get(speaker)!.first;
}

/** "Guest · 3 episodes · since 2025". */
export function factLine({ episodes, host }: PersonPage): string {
  const fact = personFact({ count: episodes.length, host });
  return episodes.length > 1
    ? `${fact} · since ${new Date(episodes.at(-1)!.published).getFullYear()}`
    : fact;
}

/** A sentence that says who they are to the show and what they are on. */
export function introduction({ episodes, host, name }: PersonPage, show: string): string {
  const role = host ? 'a host' : 'a guest';
  const latest = `“${episodes[0]!.title}”`;
  return episodes.length === 1
    ? `${name} is ${role} on an episode of ${show}, ${latest}.`
    : `${name} is ${role} on ${episodes.length} episodes of ${show}, most recently ${latest}.`;
}

export interface PeopleGroup {
  label: 'Hosts' | 'Guests';
  people: Array<PersonPage>;
}

/** Everyone with a page, for /people: hosts by episodes, guests by name. */
export async function hostsAndGuests(): Promise<Array<PeopleGroup>> {
  const everyone = [...(await personPages()).values()].sort((a, b) =>
    a.name.localeCompare(b.name, 'en')
  );
  const groups: Array<PeopleGroup> = [
    {
      label: 'Hosts',
      people: everyone
        .filter(({ host }) => host)
        .sort((a, b) => b.episodes.length - a.episodes.length)
    },
    { label: 'Guests', people: everyone.filter(({ host }) => !host) }
  ];
  return groups.filter(({ people }) => people.length > 0);
}
