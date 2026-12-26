// A collection as the settings page edits it, and which episodes it holds,
// worked out as Starpod does when it builds the site.
import { matchesWords } from 'starpod/src/components/explorer/query.ts';

import type { FeedEpisode } from '../server/feed';
import type { ShowCollection } from '../server/model';
import { matchProblem } from './fields';

/** The episodes its words add to the ones it lists, newest first. `episodes` are oldest first. */
export function addedByTitle(collection: ShowCollection, episodes: readonly FeedEpisode[]): FeedEpisode[] {
  const words = (collection.match ?? []).filter((match) => !matchProblem(match));
  if (!words.length) return [];
  const listed = new Set(collection.episodes);
  return episodes.filter(({ id, title }) => !listed.has(id) && words.some((match) => matchesWords(title, match))).toReversed();
}

/** How many of the feed's episodes it holds. */
export function countOf(collection: ShowCollection, episodes: readonly FeedEpisode[]): number {
  const listed = new Set(collection.episodes);
  return episodes.filter(({ id }) => listed.has(id)).length + addedByTitle(collection, episodes).length;
}

/** `ids` with the one at `from` moved to `to`. */
export function moved<T>(ids: readonly T[], from: number, to: number): T[] {
  const rest = ids.toSpliced(from, 1);
  return rest.toSpliced(to, 0, ids[from]!);
}
