import { getCollection, getEntry } from 'astro:content';

import { getRssCues, parseMarkdownCues, type TranscriptCue } from './cues';
import { cleanTranscript } from './llms';
import type { Episode } from './rss';
import { getRssTranscriptText, prefetchTranscripts } from './transcript';

/**
 * Timed lines for an episode: a markdown transcript in the site's content
 * collection wins (it names speakers), then the feed's transcript. Server-only.
 */
export async function getEpisodeCues(
  episode: Episode
): Promise<Array<TranscriptCue> | null> {
  if (episode.episodeNumber && episode.episodeNumber !== 'Bonus') {
    let entry;
    try {
      entry = await getEntry('transcripts', episode.episodeNumber);
    } catch {
      entry = undefined;
    }
    if (entry?.body) {
      const cues = parseMarkdownCues(entry.body);
      if (cues.length) {
        return cues;
      }
    }
  }
  return getRssCues(episode);
}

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
  if (episode.episodeNumber && episode.episodeNumber !== 'Bonus') {
    const transcript = await getEntry('transcripts', episode.episodeNumber);
    const cleaned = transcript?.body ? cleanTranscript(transcript.body) : '';
    if (cleaned) {
      return cleaned;
    }
  }
  return (await getRssTranscriptText(episode)) || '';
}

/**
 * Start downloading the feed transcripts the build will read: those of the
 * episodes whose timed lines `getEpisodeCues` can't take from a markdown
 * transcript. Server-only.
 */
export async function prefetchFeedTranscripts(
  episodes: Array<Episode>
): Promise<void> {
  let timed: Set<string>;
  try {
    const entries = await getCollection('transcripts');
    timed = new Set(
      entries
        .filter((entry) => entry.body && parseMarkdownCues(entry.body).length)
        .map((entry) => entry.id)
    );
  } catch {
    timed = new Set();
  }
  prefetchTranscripts(
    episodes.filter(
      ({ episodeNumber }) =>
        !episodeNumber || episodeNumber === 'Bonus' || !timed.has(episodeNumber)
    )
  );
}
