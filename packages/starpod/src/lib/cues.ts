import { isHtml, readHtmlTurns } from './html-transcript';
import type { Episode } from './rss';
import {
  fetchTranscriptText,
  parseCues,
  readJsonSegment,
  type JsonSegment
} from './transcript';

/**
 * A short, timed line of speech for the live transcript performance. `v` is
 * the voice: the speaker's order of first appearance (0, 1, 2…), absent when
 * the source carries no speaker names (plain captions). `n` is the name.
 */
export interface TranscriptCue {
  s: number;
  t: string;
  v?: number;
  n?: string;
}

interface Segment {
  start: number;
  text: string;
  speaker?: string;
}

// Lines longer than this are split at sentence ends so the live line stays a
// phrase, not a paragraph.
const CUE_TARGET_CHARS = 140;

export function mergeIntoLines(segments: Array<Segment>): Array<TranscriptCue> {
  const voices = new Map<string, number>();
  const lines: Array<TranscriptCue> = [];
  let current: TranscriptCue | null = null;
  let speaker: string | undefined;

  for (const segment of segments) {
    const endsSentence = current ? /[.!?]["”’)]?$/.test(current.t) : false;
    // Never break mid-sentence unless a line runs far past the target; a
    // transcript paragraph that was cut mid-thought joins the next one.
    const startNew =
      !current ||
      segment.speaker !== speaker ||
      (current.t.length >= CUE_TARGET_CHARS / 2 && endsSentence) ||
      current.t.length >= CUE_TARGET_CHARS * 1.6;

    if (startNew) {
      speaker = segment.speaker;
      current = { s: Math.round(segment.start * 10) / 10, t: segment.text };
      if (speaker) {
        if (!voices.has(speaker)) {
          voices.set(speaker, voices.size);
        }
        current.v = voices.get(speaker);
        current.n = speaker;
      }
      lines.push(current);
    } else if (current) {
      current.t = `${current.t} ${segment.text}`;
    }
  }

  return rankVoices(lines);
}

/**
 * The two people who talk the most get the two signature voices (0 and 1, in
 * order of first appearance); everyone else (intros, guests, ads) shares the
 * supporting voices from 2 up.
 */
function rankVoices(lines: Array<TranscriptCue>): Array<TranscriptCue> {
  const counts = new Map<string, number>();
  const firstSeen: Array<string> = [];
  for (const line of lines) {
    if (!line.n) {
      continue;
    }
    if (!counts.has(line.n)) {
      firstSeen.push(line.n);
    }
    counts.set(line.n, (counts.get(line.n) ?? 0) + 1);
  }
  const leads = [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([name]) => name)
    .sort((a, b) => firstSeen.indexOf(a) - firstSeen.indexOf(b));
  const supporting = firstSeen.filter((name) => !leads.includes(name));
  for (const line of lines) {
    if (line.n) {
      const lead = leads.indexOf(line.n);
      line.v = lead !== -1 ? lead : 2 + (supporting.indexOf(line.n) % 4);
    }
  }
  return lines;
}

const MARKDOWN_LINE =
  /^\s*\[(?:(\d+):)?(\d{1,2}):(\d{2})\]\s*(?:(?:\*\*|__)?([^:\n[\]*_]{1,40}):(?:\*\*|__)?\s*)?(.*)$/;

// `**Speaker:** [MM:SS] text`, the speaker before the time.
const SPEAKER_FIRST =
  /^\s*(?:#{1,6}\s+)?((?:\*\*|__)[^:\n[\]*_]{1,40}:(?:\*\*|__))\s*(\[(?:\d+:)?\d{1,2}:\d{2}\])/;

/**
 * A markdown transcript's paragraphs, each with its time first. The speaker
 * may come first instead, when most paragraphs are written so: a transcript
 * with only a few of them is missing most of its times, and its few lines
 * would replace the feed's complete ones.
 */
function timeFirstParagraphs(markdown: string): Array<string> {
  const paragraphs = markdown
    .replace(/\r\n?/g, '\n')
    .split(/\n{2,}/)
    .filter((text) => text.trim());
  const speakerFirst = paragraphs.filter((text) => SPEAKER_FIRST.test(text));
  return speakerFirst.length > paragraphs.length / 2
    ? paragraphs.map((text) => text.replace(SPEAKER_FIRST, '$2 $1'))
    : paragraphs;
}

function stripInlineMarkdown(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/(\*\*|__|\*|_|`)/g, '');
}

/**
 * Parse a markdown transcript (`[HH:MM:SS] Speaker: text` paragraphs, or
 * `**Speaker:** [HH:MM:SS] text`) into timed lines with voices. Long speeches
 * split into sentences, so they still perform one phrase at a time.
 */
export function parseMarkdownCues(markdown: string): Array<TranscriptCue> {
  return mergeIntoLines(
    paceSentences(
      timeFirstParagraphs(markdown).flatMap((block) => {
        const match = block.replace(/\n/g, ' ').match(MARKDOWN_LINE);
        if (!match) {
          return [];
        }
        const [, h, m, sec, name, text] = match;
        return {
          start: Number(h ?? 0) * 3600 + Number(m) * 60 + Number(sec),
          speaker: name?.trim(),
          text: stripInlineMarkdown(text)
        };
      })
    )
  );
}

/**
 * Paragraphs as timed sentences. Each starts partway from its paragraph's time
 * to the next one's, in proportion to the text before it, so the live line
 * moves at roughly the pace of speech. A paragraph without a time follows on
 * from the one before it, or from 0:00 if it is first.
 */
function paceSentences(
  paragraphs: Array<{ start?: number; speaker?: string; text: string }>
): Array<Segment> {
  const spans: Array<{ start: number; sentences: Array<Omit<Segment, 'start'>> }> = [];
  for (const { start, speaker, text } of paragraphs) {
    const since = start ?? spans.at(-1)?.start ?? 0;
    // Paragraphs with one time share its span, so the later one follows the earlier.
    if (since !== spans.at(-1)?.start) {
      spans.push({ start: since, sentences: [] });
    }
    // Only at a space: "transistor.fm" and "3.5" are one word.
    for (const sentence of text.split(/(?<=[.!?]["”’)]?)\s+/)) {
      if (sentence.trim()) {
        spans.at(-1)!.sentences.push({ text: sentence.trim(), speaker });
      }
    }
  }

  return spans.flatMap(({ start, sentences }, index) => {
    const total = sentences.reduce((sum, { text }) => sum + text.length, 0) || 1;
    const next = spans[index + 1]?.start;
    const span = next && next > start ? next - start : total / 15;
    let offset = 0;
    return sentences.map(({ text, speaker }) => {
      const segment = { start: start + (span * offset) / total, text, speaker };
      offset += text.length;
      return segment;
    });
  });
}

/**
 * An HTML transcript's sentences, for the live lines: none unless most of its
 * paragraphs have a time, as the pace of the rest would be a guess.
 */
function htmlSegments(raw: string): Array<Segment> {
  const turns = readHtmlTurns(raw);
  const timed = turns.filter(({ start }) => start !== undefined);
  return timed.length > turns.length / 2 ? paceSentences(turns) : [];
}

/**
 * Timed segments from a JSON transcript (either field naming; see
 * `readJsonSegment`). Segments without a time or text are dropped.
 */
export function jsonSegments(data: { segments?: Array<JsonSegment> } | null): Array<Segment> {
  return (data?.segments ?? []).flatMap((segment) => {
    const { start, text, speaker } = readJsonSegment(segment);
    return start !== undefined && text ? [{ start, text, speaker }] : [];
  });
}

/**
 * Timed lines from the feed's `<podcast:transcript>` (VTT/SRT cues, JSON
 * segments or timed HTML). Returns `null` when none is available.
 */
const rssCueCache = new Map<string, Promise<Array<TranscriptCue> | null>>();

export function getRssCues(
  episode: Episode
): Promise<Array<TranscriptCue> | null> {
  const url = episode.transcriptUrl;
  if (!url) {
    return Promise.resolve(null);
  }
  let pending = rssCueCache.get(url);
  if (!pending) {
    pending = fetchRssCues(episode, url);
    rssCueCache.set(url, pending);
    // Forget misses so a failed download can be retried on a later request.
    void pending.then((cues) => {
      if (!cues) {
        rssCueCache.delete(url);
      }
    });
  }
  return pending;
}

async function fetchRssCues(
  episode: Episode,
  url: string
): Promise<Array<TranscriptCue> | null> {
  const download = await fetchTranscriptText(url);
  if (!download) {
    return null;
  }
  const type = (episode.transcriptType || download.type).toLowerCase();
  try {
    if (type.includes('json')) {
      const segments = jsonSegments(JSON.parse(download.raw));
      return segments.length ? mergeIntoLines(segments) : null;
    }
    // Plain text, with the speaker from any WebVTT voice span.
    const cues = isHtml(download.raw, type) ? htmlSegments(download.raw) : parseCues(download.raw);
    return cues.length ? mergeIntoLines(cues) : null;
  } catch {
    return null;
  }
}
