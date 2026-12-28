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
import type { Host } from '../utils/config';
import { sameName, type CastPerson } from './cast';
import { getCast, slugFinder } from './cast-source';
import { whoIsWho } from './identity';
import { once } from './once';
import { getLoadableImage, remoteSize, type RemoteSize } from './remote-image';
import { getAllEpisodes } from './rss';

// The configured hosts by the ids `peopleBySlug` gives them.
let hostById = new Map<string, Host>();

/**
 * Each episode's hosts and guests, keyed by episode slug: the cast's where
 * it lists the episode (no one, if it says so), else the feed's. A name the feed gives is whoever
 * `whoIsWho` says, so one person has one id, and one photo, across both.
 * Gathered once.
 */
export const peopleBySlug = once(
  async (): Promise<Map<string, Array<CastPerson>>> => {
    const [cast, episodes] = await Promise.all([getCast(), getAllEpisodes()]);
    const slugOf = slugFinder(episodes);
    const personOf = new Map(cast.people.map((person) => [person.id, person]));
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
    // Empty, so that neither fallback below adds anyone. An appearance by
    // someone the cast doesn't have is a mistake, not no one: those fall back.
    const appearedOn = new Set(cast.appearances.map(({ episode }) => slugOf(episode)));
    for (const slug of (cast.episodes ?? []).map(slugOf)) {
      if (slug && !appearedOn.has(slug)) {
        bySlug.set(slug, []);
      }
    }
    const who = whoIsWho(
      cast,
      config.hosts,
      [...episodes]
        .sort((a, b) => a.published - b.published)
        .flatMap((episode) => episode.people ?? [])
    );
    hostById = who.hostById;
    const credit = (name: string, isHost: boolean, img?: string, href?: string) => {
      const person = who.byName(name);
      const { id, record } = person;
      return {
        bio: record?.bio,
        id,
        img: record?.img ?? img ?? null,
        isHost,
        name: record?.name ?? name,
        // A close spelling may yet be someone else's, and so may its link.
        url: record?.url ?? (sameName(name, person.name) ? href : undefined)
      };
    };
    for (const { episodeSlug, people } of episodes) {
      if (people && !bySlug.has(episodeSlug)) {
        bySlug.set(
          episodeSlug,
          people.map(({ href, img, name, role }) => credit(name, role === 'host', img, href))
        );
      }
    }
    // An episode with no people anywhere has the show's hosts.
    const hosts = config.hosts.map(({ img, name }) => credit(name, true, img));
    for (const episode of episodes) {
      if (!bySlug.has(episode.episodeSlug) && hosts.length > 0) {
        bySlug.set(episode.episodeSlug, hosts);
      }
    }
    return bySlug;
  }
);

/** An episode's guests' names, alphabetically, as `peopleBySlug` has them. */
export async function guestNames(episodeSlug: string): Promise<Array<string>> {
  return ((await peopleBySlug()).get(episodeSlug) ?? [])
    .filter((person) => !person.isHost)
    .map((person) => person.name)
    .sort((a, b) => a.localeCompare(b));
}

/** The configured host a person is, by their id, for their profile links. */
export async function configuredHost(id: string): Promise<Host | undefined> {
  await peopleBySlug();
  return hostById.get(id);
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
