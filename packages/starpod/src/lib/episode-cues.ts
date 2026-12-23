import { getCollection, getEntry, type CollectionEntry } from 'astro:content';

import { getRssCues, parseMarkdownCues, type TranscriptCue } from './cues';
import type { Episode } from './rss';
import { prefetchTranscripts } from './transcript';

type TranscriptEntry = CollectionEntry<'transcripts'>;

/** A transcript file's name without its folder or extension. */
const fileName = (entry: TranscriptEntry) =>
  entry.filePath?.replace(/^.*\//, '').replace(/\.mdx?$/, '');

/**
 * An episode's markdown transcript in the site's `transcripts` collection:
 * the file named by its episode number (`42.md`), else the one named by its
 * URL slug (`my-bonus-episode.md`). A bonus episode only has the slug: the
 * number a feed gives one is often that of the episode it goes with.
 * Undefined when there is none, or the site has no such collection.
 * Server-only.
 */
export async function getTranscriptEntry(
  episode: Episode
): Promise<TranscriptEntry | undefined> {
  try {
    const { episodeNumber } = episode;
    if (episodeNumber && episodeNumber !== 'Bonus') {
      const byNumber = await getEntry('transcripts', episodeNumber);
      if (byNumber) {
        return byNumber;
      }
    }
    const entries = await getCollection('transcripts');
    return episode.episodeSlug
      ? entries.find((entry) => fileName(entry) === episode.episodeSlug)
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Timed lines for an episode: a markdown transcript in the site's content
 * collection wins (it names speakers), then the feed's transcript. Server-only.
 */
export async function getEpisodeCues(
  episode: Episode
): Promise<Array<TranscriptCue> | null> {
  const entry = await getTranscriptEntry(episode);
  if (entry?.body) {
    const cues = parseMarkdownCues(entry.body);
    if (cues.length) {
      return cues;
    }
  }
  return getRssCues(episode);
}

/**
 * Start downloading the feed transcripts the build will read: those of the
 * episodes whose timed lines `getEpisodeCues` can't take from a markdown
 * transcript. Server-only.
 */
export async function prefetchFeedTranscripts(
  episodes: Array<Episode>
): Promise<void> {
  let timed: Array<TranscriptEntry>;
  try {
    const entries = await getCollection('transcripts');
    timed = entries.filter(
      (entry) => entry.body && parseMarkdownCues(entry.body).length
    );
  } catch {
    timed = [];
  }
  const byNumber = new Set(timed.map((entry) => entry.id));
  const bySlug = new Set(timed.map(fileName).filter(Boolean));
  prefetchTranscripts(
    episodes.filter(
      ({ episodeNumber, episodeSlug }) =>
        !(
          (episodeNumber &&
            episodeNumber !== 'Bonus' &&
            byNumber.has(episodeNumber)) ||
          bySlug.has(episodeSlug)
        )
    )
  );
}
