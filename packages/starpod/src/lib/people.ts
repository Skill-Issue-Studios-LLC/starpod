/**
 * Who is on each episode, for every page that shows people. Like
 * transcripts (a markdown file, else the feed's), people come from the first
 * source that names the episode: the site's cast source (src/cast), else the
 * feed's `<podcast:person>` tags (src/lib/feed.ts), else the show's
 * hosts from the config.
 *
 * Server-only.
 */
import type { ImageMetadata } from 'astro';
import config from 'virtual:starpod/config';

// The face for someone without a photo, light or dark with the page.
import avatar from '../assets/avatar.svg?url';
import type { Cast } from '../cast';
import type { Host } from '../utils/config';
import { dasherize } from '../utils/dasherize';
import { couldBeAny, matchEach, sameName, type CastPerson } from './cast';
import { getCast, slugFinder } from './cast-source';
import { addressesOf } from './person-link';
import { getLoadableImage, remoteSize, type RemoteSize } from './remote-image';
import { getAllEpisodes } from './rss';

let people: Promise<Map<string, Array<CastPerson>>> | undefined;
// A configured host by the name an episode gives them; null for a name more
// than one person goes by, which links no one's profiles.
const hostByName = new Map<string, Host | null>();

function nameHost(name: string, host: Host | null) {
  const known = hostByName.get(name);
  hostByName.set(name, known === undefined || known === host ? host : null);
}

/**
 * Each episode's hosts and guests, keyed by episode slug: the cast's where
 * it lists the episode, else the feed's. A name the feed gives that the cast
 * knows (the same name, or likely the same person: `joinOf`) is that record,
 * so one person has one id, and one photo, across both. Gathered once.
 */
export function peopleBySlug(): Promise<Map<string, Array<CastPerson>>> {
  people ??= (async () => {
    const [cast, episodes] = await Promise.all([getCast(), getAllEpisodes()]);
    const everyone = cast.people;
    const slugOf = slugFinder(episodes);
    const personOf = new Map(everyone.map((person) => [person.id, person]));
    const bySlug = new Map<string, Array<CastPerson>>();
    // One episode may be named by its feed id and its slug both; a person
    // appears on it once, as the first appearance in the cast has them.
    const seen = new Set<string>();
    for (const { episode, personId, isHost } of cast.appearances) {
      const slug = slugOf(episode);
      const person = personOf.get(personId);
      const key = `${slug}\0${personId}`;
      if (slug && person && !seen.has(key)) {
        seen.add(key);
        bySlug.set(slug, [...(bySlug.get(slug) ?? []), { ...person, isHost }]);
      }
    }
    const recordOf = matchEach(
      [
        ...episodes.flatMap(
          (episode) => episode.people?.map((person) => person.name) ?? []
        ),
        ...config.hosts.map((host) => host.name)
      ],
      everyone.map((person) => person.name)
    );
    const byName = new Map(everyone.map((person) => [person.name, person]));
    const shared = new Set(
      everyone
        .map((person) => person.name)
        .filter((name, index, names) => names.indexOf(name) !== index)
    );
    // The cast's one record for a name; none when two of its people share it.
    const recordFor = (name: string) => {
      const match = recordOf.get(name);
      return match !== undefined && !shared.has(match)
        ? byName.get(match)
        : undefined;
    };
    const linksOf = (isTheirs: (name: string) => boolean) =>
      episodes.flatMap(
        (episode) =>
          episode.people?.filter(({ name }) => isTheirs(name)).map(({ href }) => href) ?? []
      );
    const joins = new Map<string, { record?: Cast['people'][number]; respelled: boolean }>();
    // The record a feed name joins. One spelled differently ("Jen Lee",
    // "Jennifer Lee") may still be someone else ("Erica Lee", "Eric Lee"):
    // they are when the two have links and none agree, and otherwise the
    // build says they were joined.
    const joinOf = (name: string) => {
      const known = joins.get(name);
      if (known) {
        return known;
      }
      const record = recordFor(name);
      const respelled = record !== undefined && !sameName(name, record.name);
      let join = { record, respelled };
      if (respelled) {
        const theirs = addressesOf(linksOf((other) => other === name));
        const recorded = addressesOf([
          record.url,
          ...linksOf((other) => sameName(other, record.name))
        ]);
        const host = config.hosts.find((host) => recordOf.get(host.name) === record.name);
        const agreed = recorded.union(
          addressesOf([host?.website, host?.twitter, host?.github])
        );
        if (theirs.size > 0 && recorded.size > 0 && theirs.isDisjointFrom(agreed)) {
          join = { record: undefined, respelled: false };
        } else {
          console.warn(
            `[starpod] The feed's “${name}” is taken to be “${record.name}” in the cast, so they share one page. If they are two people, add “${name}” to the cast; if they are one, use one spelling.`
          );
        }
      }
      joins.set(name, join);
      return join;
    };
    // A feed host no one in the cast could be goes by the configured host
    // their name surely is, as `matchEach` matches names, unless two
    // configured hosts share that name.
    const castNames = everyone.map((person) => person.name);
    // The id of someone the cast has no one record for. A name that could be
    // several of its people may not take the id of any one of them.
    const idFor = (name: string) => {
      const id = dasherize(name).normalize();
      if (!personOf.has(id) || !couldBeAny(name, castNames)) {
        return id;
      }
      let suffix = 2;
      while (personOf.has(`${id}-${suffix}`)) {
        suffix++;
      }
      return `${id}-${suffix}`;
    };
    const hostNames = config.hosts.map((host) => host.name);
    const soleHost = (name: string | undefined) =>
      name && hostNames.indexOf(name) === hostNames.lastIndexOf(name)
        ? config.hosts[hostNames.indexOf(name)]
        : undefined;
    const hostOf = matchEach(
      episodes.flatMap(
        (episode) =>
          episode.people
            ?.filter((person) => person.role === 'host')
            .map((person) => person.name) ?? []
      ),
      hostNames
    );
    for (const episode of episodes) {
      if (!episode.people || bySlug.has(episode.episodeSlug)) {
        continue;
      }
      bySlug.set(
        episode.episodeSlug,
        episode.people.map((person) => {
          const { record, respelled } = joinOf(person.name);
          const host =
            person.role === 'host' && !couldBeAny(person.name, castNames)
              ? soleHost(hostOf.get(person.name))
              : undefined;
          if (host) {
            nameHost(person.name, host);
          }
          return {
            bio: record?.bio,
            id: record?.id ?? idFor(host?.name ?? person.name),
            img: record?.img ?? person.img ?? null,
            isHost: person.role === 'host',
            name: record?.name ?? person.name,
            url: record?.url ?? (respelled ? undefined : person.href)
          };
        })
      );
    }
    // An episode with no people anywhere has the show's hosts.
    const hosts = config.hosts.map((host) => {
      const record = recordFor(host.name);
      const match = recordOf.get(host.name);
      nameHost(
        match ?? host.name,
        match !== undefined && shared.has(match) ? null : host
      );
      return {
        bio: record?.bio,
        id: record?.id ?? idFor(host.name),
        img: record?.img ?? host.img ?? null,
        isHost: true,
        name: record?.name ?? host.name,
        url: record?.url
      };
    });
    for (const episode of episodes) {
      if (!bySlug.has(episode.episodeSlug) && hosts.length > 0) {
        bySlug.set(episode.episodeSlug, hosts);
      }
    }
    return bySlug;
  })();
  return people;
}

/** An episode's guests' names, alphabetically, as `peopleBySlug` has them. */
export async function guestNames(episodeSlug: string): Promise<Array<string>> {
  return ((await peopleBySlug()).get(episodeSlug) ?? [])
    .filter((person) => !person.isHost)
    .map((person) => person.name)
    .sort((a, b) => a.localeCompare(b));
}

/**
 * The configured host a cast person is, by the name `peopleBySlug()` gives
 * them, for their profile links.
 */
export async function configuredHost(name: string): Promise<Host | undefined> {
  await peopleBySlug();
  return hostByName.get(name) ?? undefined;
}

const photos = import.meta.glob<{ default: ImageMetadata }>(
  '/src/img/people/*.{jpeg,jpg,png,webp}'
);

/**
 * A person's photo, for Astro's images: the file in the site's
 * src/img/people, or a URL Astro can load, with its size. Undefined, for the
 * avatar, when there is no photo, no such file, or a URL that doesn't load.
 */
export async function photoOf(
  img: string | null | undefined
): Promise<ImageMetadata | (RemoteSize & { src: string; remote: true }) | undefined> {
  if (!img) {
    return undefined;
  }
  if (/^https?:\/\//i.test(img)) {
    const size = await remoteSize(img);
    return size && { ...size, src: img, remote: true };
  }
  return (await photos[`/src/img/people/${img}`]?.())?.default;
}

const faces = new Map<string, Promise<string>>();

/**
 * A person's face, square at `size`: their photo (a file in src/img/people,
 * or an image URL, as WebP; an SVG URL as it is), else the avatar.
 */
export function faceOf(
  img: string | null | undefined,
  size: number
): Promise<string> {
  const key = `${img ?? ''}@${size}`;
  if (!faces.has(key)) {
    faces.set(
      key,
      (async () => {
        const photo = await photoOf(img);
        const src = photo && 'remote' in photo ? photo.src : photo;
        if (!src) {
          return avatar;
        }
        // An SVG scales itself, and Astro's image service can't convert it.
        if (photo && 'remote' in photo && photo.format === 'svg') {
          return photo.src;
        }
        try {
          return (
            await getLoadableImage({
              src,
              width: size,
              height: size,
              format: 'webp',
              quality: 75
            })
          ).src;
        } catch {
          return avatar;
        }
      })()
    );
  }
  return faces.get(key)!;
}
