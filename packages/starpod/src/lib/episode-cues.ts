import { getCollection, type CollectionEntry } from 'astro:content';

import { getRssCues, parseMarkdownCues, type TranscriptCue } from './cues';
import { cleanTranscript } from './llms';
import type { Episode } from './rss';
import { getRssTranscriptText, prefetchTranscripts } from './transcript';

type TranscriptEntry = CollectionEntry<'transcripts'>;

/** The number an episode's transcript can be named by: none for a bonus. */
const numberOf = ({ episodeNumber }: Episode) =>
  episodeNumber && episodeNumber !== 'Bonus' ? episodeNumber : undefined;

/** The transcript named by an episode's slug, directly in the transcripts
 * folder (not in a subfolder), by its file name without the extension. The
 * two may spell an accent differently. */
const bySlug = (entries: Array<TranscriptEntry>, slug: string) =>
  slug
    ? entries.find(
        (entry) =>
          !entry.id.includes('/') &&
          entry.filePath
            ?.replace(/^.*\//, '')
            .replace(/\.mdx?$/, '')
            .normalize() === slug.normalize()
      )
    : undefined;

/** An episode's transcript among the site's: number first, else slug. */
const pick = (entries: Array<TranscriptEntry>, episode: Episode) => {
  const number = numberOf(episode);
  return (
    (number && entries.find((entry) => entry.id === number)) ||
    bySlug(entries, episode.episodeSlug)
  );
};

let transcripts: Promise<Array<TranscriptEntry>> | undefined;

/** The site's markdown transcripts, read once per build: Astro copies the
 * whole collection on every call, and for a site without one, returns none
 * and logs a warning. In dev each request reads afresh. */
const loadTranscripts = () =>
  import.meta.env.DEV
    ? getCollection('transcripts')
    : (transcripts ??= getCollection('transcripts'));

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
  return pick(await loadTranscripts(), episode);
}

/**
 * Timed lines for an episode: a markdown transcript in the site's content
 * collection wins (it names speakers), then the feed's transcript. Server-only.
 */
export async function getEpisodeCues(
  episode: Episode
): Promise<Array<TranscriptCue> | null> {
  const cues = markdownCues(await getTranscriptEntry(episode));
  return cues.length ? cues : getRssCues(episode);
}

/** A markdown transcript's timed lines; none when it has no words, only
 * timestamps, so the feed's stand in as they do for the page. */
const markdownCues = (entry: TranscriptEntry | undefined) =>
  entry?.body && cleanTranscript(entry.body)
    ? parseMarkdownCues(entry.body)
    : [];

// Each episode's transcript text, once per build, so the episode's markdown
// twin and /llms-full.txt agree on it even when a feed download fails for one
// and not the other. In dev each request reads afresh.
const transcriptTexts = new Map<string, Promise<string>>();

/**
 * An episode's transcript as plain markdown: the site's markdown transcript
 * without its timestamps, else the feed's transcript when it parses. Empty
 * when neither is usable. Server-only.
 */
export function getEpisodeTranscriptText(episode: Episode): Promise<string> {
  if (import.meta.env.DEV) {
    return readTranscriptText(episode);
  }
  let text = transcriptTexts.get(episode.episodeSlug);
  if (!text) {
    text = readTranscriptText(episode);
    transcriptTexts.set(episode.episodeSlug, text);
  }
  return text;
}

async function readTranscriptText(episode: Episode): Promise<string> {
  const transcript = await getTranscriptEntry(episode);
  const cleaned = transcript?.body ? cleanTranscript(transcript.body) : '';
  return cleaned || (await getRssTranscriptText(episode)) || '';
}

/**
 * Start downloading the feed transcripts the build will read: those of the
 * episodes whose timed lines `getEpisodeCues` can't take from a markdown
 * transcript. Never rejects, as its callers don't wait for it: a collection
 * that can't be read fails the lookups that do. Server-only.
 */
export async function prefetchFeedTranscripts(
  episodes: Array<Episode>
): Promise<void> {
  const entries = await loadTranscripts().catch(() => undefined);
  if (!entries) {
    return;
  }
  prefetchTranscripts(
    episodes.filter((episode) => !markdownCues(pick(entries, episode)).length)
  );
}
