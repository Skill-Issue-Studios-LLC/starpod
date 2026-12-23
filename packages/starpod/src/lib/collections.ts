/**
 * The config's `collections` with their episodes. Server-only.
 */
import { collections as configured } from 'virtual:starpod/pages';

import { matchesWords } from '../components/explorer/query';
import type { Collection } from '../utils/collections';
import { notesText } from './notes-text';
import { getAllEpisodes, type Episode } from './rss';

export interface EpisodeCollection {
  slug: string;
  title: string;
  intro?: string;
  description?: string;
  episodes: Array<Episode>;
}

/**
 * Each collection's episodes: the ones it lists, in its order, then the ones
 * its words match, in feed order (newest first). An entry that names no episode is skipped
 * and a collection with no episodes left out, each with a warning.
 */
export function fillCollections(
  collections: Array<Collection>,
  episodes: Array<Episode>
): Array<EpisodeCollection> {
  const byId = new Map(episodes.map((episode) => [episode.id, episode]));
  const bySlug = new Map(episodes.map((episode) => [episode.episodeSlug, episode]));
  const texts = new Map<Episode, string>();
  const textOf = (episode: Episode) => {
    if (!texts.has(episode)) {
      texts.set(episode, `${episode.title}\n${notesText(episode.content)}`);
    }
    return texts.get(episode)!;
  };

  return collections.flatMap(({ episodes: listed = [], match = [], ...collection }) => {
    const members = new Set<Episode>();
    for (const key of listed) {
      const episode = byId.get(key) ?? bySlug.get(key);
      if (episode) {
        members.add(episode);
      } else {
        console.warn(
          `[starpod] Collection "${collection.slug}" lists "${key}", which is no episode's feed id or slug. Skipped it.`
        );
      }
    }
    if (match.length) {
      for (const episode of episodes) {
        if (match.some((words) => matchesWords(textOf(episode), words))) {
          members.add(episode);
        }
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

let filled: Promise<Array<EpisodeCollection>> | undefined;

/** The site's published collections, in the config's order. Gathered once. */
export function getCollections(): Promise<Array<EpisodeCollection>> {
  filled ??= configured.length
    ? getAllEpisodes().then((episodes) => fillCollections(configured, episodes))
    : Promise.resolve([]);
  return filled;
}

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
