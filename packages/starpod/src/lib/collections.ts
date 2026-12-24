/**
 * The config's `collections` with their episodes. Server-only.
 */
import { matchesWords } from '../components/explorer/query';
import type { Collection } from '../utils/collections';
import type { StarpodConfig } from '../utils/config';
import { oldestFirst } from './episode-slugs';
import { getAllEpisodes, once, resolveCollections, type Episode } from './rss';

export interface EpisodeCollection {
  slug: string;
  title: string;
  intro?: string;
  description?: string;
  episodes: Array<Episode>;
}

/**
 * Each collection's episodes: the ones it lists, in its order, then the ones
 * its words match by title, newest first whatever the feed's order. An entry
 * that names no episode is skipped and a collection with no episodes left out,
 * each with a warning.
 */
export function fillCollections(
  collections: Array<Collection>,
  episodes: Array<Episode>
): Array<EpisodeCollection> {
  const byId = new Map(episodes.map((episode) => [episode.id, episode]));
  const bySlug = new Map(episodes.map((episode) => [episode.episodeSlug, episode]));
  const newestFirst = oldestFirst(
    episodes.map(({ episodeNumber, published, undated }) => ({
      published: undated ? undefined : published,
      itunes_episode: Number(episodeNumber) || undefined
    }))
  )
    .map(([index]) => episodes[index]!)
    .reverse();

  return collections.flatMap(({ episodes: listed = [], match = [], ...collection }) => {
    const members = new Set<Episode>();
    for (const key of listed) {
      // Slugs are NFC; one written in the config may not be.
      const episode = byId.get(key) ?? bySlug.get(key.normalize());
      if (episode) {
        members.add(episode);
      } else {
        console.warn(
          `[starpod] Collection "${collection.slug}" lists "${key}", which is no episode's feed id or slug. Skipped it.`
        );
      }
    }
    for (const episode of newestFirst) {
      if (match.some((words) => matchesWords(episode.title, words))) {
        members.add(episode);
      }
    }
    if (!members.size) {
      console.warn(
        `[starpod] Collection "${collection.slug}" has no episodes, so it is not published.`
      );
      return [];
    }
    return [{ ...collection, episodes: [...members] }];
  });
}

/** The site's published collections, in the config's order. */
export const getCollections = once(async (config?: StarpodConfig) => {
  const collections = await resolveCollections(config);
  return collections.length ? fillCollections(collections, await getAllEpisodes(config)) : [];
});

/** The collections' pages, for llms.txt; none without a collection. */
export async function collectionPages() {
  const collections = await getCollections();
  return collections.length
    ? [
        { path: 'collections', title: 'Collections', description: 'Episodes grouped by the show' },
        ...collections.map(({ slug, title, description }) => ({
          path: `collections/${slug}`,
          title,
          description
        }))
      ]
    : [];
}
