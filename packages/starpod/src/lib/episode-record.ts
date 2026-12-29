import type { CastPerson } from './cast';
import { getEpisodeTranscript, type EpisodeTranscript } from './episode-cues';
import { creditsOf } from './people';
import type { Episode } from './rss';

/**
 * What an episode's page, its markdown twin and /llms-full.txt all take, so
 * they can't disagree on who is on it or whether it has a transcript.
 */
export interface EpisodeRecord {
  episode: Episode;
  /** Its hosts and guests, in credit order. */
  people: Array<CastPerson>;
  transcript: EpisodeTranscript | null;
}

const records = new Map<string, Promise<EpisodeRecord>>();

const read = async (episode: Episode): Promise<EpisodeRecord> => ({
  episode,
  people: await creditsOf(episode.episodeSlug),
  transcript: await getEpisodeTranscript(episode)
});

/**
 * An episode's record, read once per build, so its pages agree even when a
 * feed download fails for one and would not for another. In dev each request
 * reads afresh. Server-only.
 */
export function episodeRecord(episode: Episode): Promise<EpisodeRecord> {
  if (import.meta.env.DEV) {
    return read(episode);
  }
  let record = records.get(episode.episodeSlug);
  if (!record) {
    record = read(episode);
    records.set(episode.episodeSlug, record);
  }
  return record;
}

/**
 * How many of the episodes have a transcript, so the site can say so instead
 * of guessing. Server-only.
 */
export async function countTranscripts(
  episodes: Array<Episode>
): Promise<number> {
  // One at a time: a record not yet read downloads its own transcript,
  // outside the prefetch's limit on how many run at once.
  let count = 0;
  for (const episode of episodes) {
    if ((await episodeRecord(episode)).transcript) count++;
  }
  return count;
}
