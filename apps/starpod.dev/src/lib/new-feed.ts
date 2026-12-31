// What an owner should know before their show reads another feed address:
// whether it is the same show, and what they set on episodes it lacks.
import type { FeedEpisode } from '../server/feed';
import type { ShowSettings } from '../server/model';

/** What /api/shows/[id]/feed answers. */
export type NewFeed = {
  url: string;
  title: string;
  artwork?: string;
  /** The settings this feed suggests, for "from your feed" and reset. */
  fromFeed: ShowSettings;
  /** Oldest first. */
  episodes: FeedEpisode[];
};

const words = (title: string) => title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export const sameTitle = (a: string, b: string) => words(a) === words(b);

/**
 * How many episodes with people or sponsors set by hand the new feed doesn't
 * have. Those choices are kept by the episode's id in the feed, and some
 * podcast hosts give every episode a new one when a show moves to them.
 * `before` is the old feed's episodes, empty when it can't be read any more.
 */
export function episodesLeftBehind(
  { people, sponsors }: Pick<ShowSettings, 'people' | 'sponsors'>,
  before: readonly Pick<FeedEpisode, 'id'>[],
  after: readonly Pick<FeedEpisode, 'id'>[]
): number {
  const had = new Set(before.map((episode) => episode.id));
  const has = new Set(after.map((episode) => episode.id));
  const chosen = new Set([
    ...people.flatMap(({ hosting, exceptions }) => [hosting?.from, hosting?.until, ...Object.keys(exceptions)]),
    ...sponsors.flatMap((sponsor) => sponsor.episodes)
  ]);
  // One the old feed had dropped already is no loss of this change.
  return [...chosen].filter((id) => id !== undefined && !has.has(id) && (!had.size || had.has(id))).length;
}
