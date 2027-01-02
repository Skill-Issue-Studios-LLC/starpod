// Collections a show could start from: the series its titles name, and the
// keywords its host puts on episodes. Suggested, never made by themselves: a
// phrase that repeats can be an ad credit as well as a series.
import type { FeedEpisode } from '../server/feed';
import type { ShowCollection } from '../server/model';
import { addedByTitle } from './collections';
import { matchProblem } from './fields';

export type Suggestion = {
  title: string;
  /** Feed ids, oldest first: a series is played from its start. */
  episodes: string[];
  /** Words its titles share, so new episodes can join; none for a keyword, or a name search can't find ("R & D"). */
  match?: string;
};

/** Episodes a group needs before it is worth a page. */
const FEWEST = 3;
/** A phrase on more of the episodes than this is the show's name or format, not a series. */
const LARGEST_SHARE = 0.6;
const MOST = 6;
/** A longer title is a mistake in the feed, and the patterns below slow down with its length. */
const LONGEST_TITLE = 500;

/** "Series: topic", "Series - topic", "Series | topic", "Series, Part 2", "Series #4", "Series with a guest". */
const AFTER_SERIES = /\s*(?::\s|\s[-–—|]\s|,?\s(?:part|pt\.?|ep\.?|episode|vol\.?)\s*\d|\s#\d|\s\d+\b|\s(?:with|w\/|ft\.?|feat\.?|featuring)\s)/i;
/** "Topic | Series" and "Topic - Series". */
const BEFORE_SERIES = /.*\s[-–—|]\s/;

const key = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** Credits and the like in brackets are never a series. */
const withoutBrackets = (title: string) => title.replace(/\s*[([][^)\]]*[)\]]/g, '').trim();

function seriesIn(title: string): string[] {
  if (title.length > LONGEST_TITLE) return [];
  const text = withoutBrackets(title);
  const end = text.search(AFTER_SERIES);
  const first = end > 0 ? text.slice(0, end) : '';
  const last = BEFORE_SERIES.test(text) ? text.replace(BEFORE_SERIES, '') : '';
  return [first, last].map((name) => name.trim()).filter((name) => key(name).length > 2);
}

/**
 * The largest groups first, leaving out any whose episodes are all in one of
 * `existing` already, or were removed from it.
 */
export function suggestCollections(
  showTitle: string,
  episodes: readonly FeedEpisode[],
  existing: readonly ShowCollection[] = []
): Suggestion[] {
  const groups = new Map<string, Omit<Suggestion, 'episodes'> & { episodes: Set<string> }>();
  const add = (kind: 'series' | 'keyword', name: string, id: string) => {
    const at = `${kind}:${key(name)}`;
    const group = groups.get(at) ?? { title: name, episodes: new Set<string>(), ...(kind === 'series' && !matchProblem(name) && { match: name }) };
    group.episodes.add(id);
    groups.set(at, group);
  };
  for (const { id, title, keywords } of episodes) {
    for (const name of new Set(seriesIn(title))) add('series', name, id);
    for (const word of keywords ?? []) add('keyword', word, id);
  }
  const made = existing.map((collection) => ({
    title: key(collection.title),
    episodes: new Set([
      ...collection.episodes,
      ...(collection.exclude ?? []),
      ...addedByTitle(collection, episodes).map(({ id }) => id)
    ])
  }));
  const seen = new Set([key(showTitle), ...made.map(({ title }) => title)]);
  return [...groups.values()]
    .map((group) => ({ ...group, episodes: [...group.episodes] }))
    .filter(({ episodes: ids }) => ids.length >= FEWEST && ids.length <= episodes.length * LARGEST_SHARE)
    .filter(({ episodes: ids }) => !made.some((collection) => ids.every((id) => collection.episodes.has(id))))
    .toSorted((a, b) => b.episodes.length - a.episodes.length)
    .filter(({ title }) => !seen.has(key(title)) && seen.add(key(title)))
    .slice(0, MOST);
}
