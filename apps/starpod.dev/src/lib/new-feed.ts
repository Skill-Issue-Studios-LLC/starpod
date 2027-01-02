// What an owner should know before their show reads another feed address:
// whether it is the same show, and what they set on episodes it lacks.
import type { FeedEpisode } from '../server/feed';
import type { Person } from '../server/cast';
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

const words = (title: string) => title.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();

export const sameTitle = (a: string, b: string) => words(a) === words(b);

/**
 * How many episodes with people, sponsors or collections set by hand the new
 * feed doesn't have. Those choices are kept by the episode's id in the feed, and some
 * podcast hosts give every episode a new one when a show moves to them.
 * `before` is the old feed's episodes, empty when it can't be read any more.
 */
export function episodesLeftBehind(
  { people, sponsors, collections = [] }: Pick<ShowSettings, 'people' | 'sponsors' | 'collections'>,
  before: readonly Pick<FeedEpisode, 'id'>[],
  after: readonly Pick<FeedEpisode, 'id'>[]
): number {
  const had = new Set(before.map((episode) => episode.id));
  const has = new Set(after.map((episode) => episode.id));
  const chosen = new Set([
    ...people.flatMap(({ exceptions }) => Object.keys(exceptions)),
    ...sponsors.flatMap((sponsor) => sponsor.episodes),
    ...collections.flatMap(({ episodes, exclude = [] }) => [...episodes, ...exclude])
  ]);
  // One the old feed had dropped already is no loss of this change.
  return [...chosen].filter((id) => !has.has(id) && (!had.size || had.has(id))).length;
}

/**
 * The people whose hosting run starts or ends on an episode the new feed
 * doesn't have. Such a run covers no episode at all (cast.ts), however many it
 * covered before. `before` is empty when the old feed can't be read any more.
 */
export function runsLeftBehind(
  people: readonly Person[],
  before: readonly Pick<FeedEpisode, 'id'>[],
  after: readonly Pick<FeedEpisode, 'id'>[]
): Person[] {
  const had = new Set(before.map((episode) => episode.id));
  const has = new Set(after.map((episode) => episode.id));
  return people.filter(({ hosting }) => {
    const ends = [hosting?.from, hosting?.until].filter((id) => id !== undefined);
    // A run the old feed had broken already is no loss of this change.
    return ends.some((id) => !has.has(id)) && (!had.size || ends.every((id) => had.has(id)));
  });
}
