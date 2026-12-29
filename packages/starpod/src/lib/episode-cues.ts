import { getCollection, type CollectionEntry } from 'astro:content';

import { getRssCues, parseMarkdownCues, type TranscriptCue } from './cues';
import { cleanTranscript, tidyMarkdown } from './llms';
import type { Episode } from './rss';
import {
  getRssTranscriptParagraphs,
  getRssTranscriptText,
  prefetchTranscripts,
  warnWithout,
  type TranscriptParagraph
} from './transcript';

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
 * Undefined when there is none, or it has no words, only timestamps, so the
 * feed's stands in. Its text keeps the times, which a reader cites by.
 */
const siteTranscript = (entries: Array<TranscriptEntry>, episode: Episode) => {
  const entry = pick(entries, episode);
  const words = entry?.body && cleanTranscript(entry.body);
  return entry && words ? { entry, text: tidyMarkdown(entry.body!) } : undefined;
};

/**
 * An episode's transcript, from the site's markdown or else the feed, with
 * its `text` as plain markdown whose paragraphs name the `[HH:MM:SS]` they are
 * spoken at, where the source gives one.
 */
export type EpisodeTranscript = { text: string } & (
  | { from: 'site'; entry: TranscriptEntry }
  | { from: 'feed'; paragraphs: Array<TranscriptParagraph> }
);

/**
 * Null when neither source has a usable transcript. Pages read it from
 * `episodeRecord` (./episode-record.ts). Server-only.
 */
export async function getEpisodeTranscript(
  episode: Episode
): Promise<EpisodeTranscript | null> {
  const site = siteTranscript(await loadTranscripts(), episode);
  if (site) {
    return { from: 'site', ...site };
  }
  // A build keeps this answer for all its pages, so it retries a failed
  // download before it settles for none. In dev, a reload is the retry.
  let paragraphs = await getRssTranscriptParagraphs(episode);
  for (let retries = import.meta.env.DEV ? 0 : 2; !paragraphs && retries; retries--) {
    paragraphs = await getRssTranscriptParagraphs(episode);
  }
  const text = paragraphs && (await getRssTranscriptText(episode));
  if (paragraphs && text) {
    return { from: 'feed', paragraphs, text };
  }
  if (episode.transcriptUrl) {
    warnWithout('transcript', episode.transcriptUrl, episode);
  }
  return null;
}

/**
 * Timed lines for an episode: a markdown transcript in the site's content
 * collection wins (it names speakers), then the feed's transcript. Server-only.
 */
export async function getEpisodeCues(
  episode: Episode
): Promise<Array<TranscriptCue> | null> {
  const cues = siteCues(await loadTranscripts(), episode);
  return cues.length ? cues : getRssCues(episode);
}

const siteCues = (entries: Array<TranscriptEntry>, episode: Episode) =>
  parseMarkdownCues(siteTranscript(entries, episode)?.entry.body ?? '');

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
    episodes.filter((episode) => !siteCues(entries, episode).length)
  );
}
