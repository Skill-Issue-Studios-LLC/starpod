import type { TranscriptCue } from '../../lib/cues';
import { loadFile, readFile } from '../load-file';

const path = (slug: string) => `/api/cues/${slug}.json`;

/** cueIndexAt() searches by start time, and not every transcript source lists
 * its lines in order. */
const inOrder = (cues: Array<TranscriptCue>) =>
  Array.isArray(cues) ? [...cues].sort((a, b) => a.s - b.s) : [];

/**
 * Timed transcript lines for an episode, in order of time, for a reader that
 * may cancel. The endpoint answers every episode, with [] when it has no
 * transcript, so a failure is the network's or the server's; it throws.
 */
export const fetchCues = (slug: string, signal: AbortSignal) =>
  readFile<Array<TranscriptCue>>(path(slug), signal).then(inOrder);

/**
 * Timed transcript lines for an episode, fetched once per visit and shared by
 * everything that reads them (the live script, the scrubber preview).
 * Resolves to an empty list when the episode has no transcript, or when its
 * lines can't be had: the next reader asks again.
 */
export const loadCues = (slug: string): Promise<Array<TranscriptCue>> =>
  loadFile<Array<TranscriptCue>>(path(slug)).then(inOrder, () => []);

/** The index of the line being spoken at `time` (binary search). */
export function cueIndexAt(cues: Array<TranscriptCue>, time: number) {
  let low = 0;
  let high = cues.length - 1;
  let found = 0;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (cues[mid].s <= time) {
      found = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return found;
}
