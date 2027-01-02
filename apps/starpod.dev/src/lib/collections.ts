// A collection as the settings page edits it, and which episodes it holds. The
// site is sent the episodes worked out here, not the words that add them.
import { matchesWords } from 'starpod/src/components/explorer/query.ts';

import type { FeedEpisode } from '../server/feed';
import type { ShowCollection } from '../server/model';
import { matchProblem } from './fields';

/** The ones a collection can hold. What `episodes` is in the rest of this file, oldest first. */
export const collectable = (episodes: readonly FeedEpisode[]) => episodes.filter((episode) => !episode.uncollectable);

/** The episodes its words add to the ones it lists, oldest first, so a series goes on in order. */
export function addedByTitle(collection: ShowCollection, episodes: readonly FeedEpisode[]): FeedEpisode[] {
  const words = (collection.match ?? []).filter((match) => !matchProblem(match));
  if (!words.length) return [];
  const decided = new Set([...collection.episodes, ...(collection.exclude ?? [])]);
  return episodes.filter(({ id, title }) => !decided.has(id) && words.some((match) => matchesWords(title, match)));
}

/** The collection as Starpod's `collections` option takes it. */
export const forSite = ({ match, exclude, ...collection }: ShowCollection, episodes: readonly FeedEpisode[]) => ({
  ...collection,
  episodes: [...collection.episodes, ...addedByTitle({ ...collection, match, exclude }, episodes).map(({ id }) => id)]
});

/** `ids` added to the ones it lists, by date. */
export function withEpisodes(collection: ShowCollection, ids: readonly string[], episodes: readonly FeedEpisode[]): ShowCollection {
  const exclude = collection.exclude?.filter((id) => !ids.includes(id));
  return {
    ...collection,
    episodes: [...collection.episodes, ...byDate(ids, episodes)],
    exclude: exclude?.length ? exclude : undefined
  };
}

/** Without the episode, which its words don't add back. */
export const withoutEpisode = (collection: ShowCollection, id: string): ShowCollection => ({
  ...collection,
  episodes: collection.episodes.filter((listed) => listed !== id),
  ...(collection.match && { exclude: [...new Set([...(collection.exclude ?? []), id])] })
});

/** How many of the feed's episodes it holds. */
export function countOf(collection: ShowCollection, episodes: readonly FeedEpisode[]): number {
  const known = new Set<string>(episodes.map(({ id }) => id));
  return collection.episodes.filter((id) => known.has(id)).length + addedByTitle(collection, episodes).length;
}

/**
 * `ids` by date. `episodes` are oldest first; an id that is none of them keeps
 * its place, since the feed may have it again later.
 */
export function byDate(ids: readonly string[], episodes: readonly FeedEpisode[], newestFirst = false): string[] {
  const wanted = new Set(ids);
  const sorted: string[] = episodes.map(({ id }) => id).filter((id) => wanted.has(id));
  const known = new Set(sorted);
  if (newestFirst) sorted.reverse();
  const next = sorted.values();
  return ids.map((id) => (known.has(id) ? next.next().value! : id));
}

/** `ids` with the one at `from` moved to `to`. */
export function moved<T>(ids: readonly T[], from: number, to: number): T[] {
  const rest = ids.toSpliced(from, 1);
  return rest.toSpliced(to, 0, ids[from]!);
}
