import { decodeEntities, escapeHtml } from './entities';
import { playTime } from './feed';
import type { Episode } from './rss';
import { reason } from '../utils/reason';
import { isWebPage, readHtmlTurns, wordsOf } from './html-transcript';

// Roughly how many characters to accumulate before starting a new paragraph
// when grouping transcript segments. Auto-generated transcripts have no real
// paragraph boundaries, so we group short segments into readable chunks.
const PARAGRAPH_TARGET_CHARS = 600;

// A paragraph of transcript text, optionally tagged with the time (in seconds)
// at which it begins so the UI can offer a "jump to this moment" control.
export interface TranscriptParagraph {
  start?: number;
  text: string;
}

/** A JSON transcript segment, in either field naming. */
export interface JsonSegment {
  body?: string;
  speaker?: string;
  /** Seconds, which some hosts write as text ("12.08"). */
  start?: number | string;
  startTime?: number | string;
  text?: string;
}

interface JsonTranscript {
  text?: string;
  segments?: Array<JsonSegment>;
}

/**
 * A JSON segment's time, text, and speaker. The Podcast Namespace format names
 * them `startTime`, `body`, and `speaker`; `start` and `text` are accepted too.
 */
export function readJsonSegment(segment: JsonSegment): {
  start?: number;
  text?: string;
  speaker?: string;
} {
  return {
    start: playTime(segment.startTime ?? segment.start),
    text: (segment.body ?? segment.text)?.trim() || undefined,
    speaker: segment.speaker || undefined
  };
}

const FETCH_TIMEOUT_MS = 10_000;
/** Far past any transcript. A feed that names its audio instead would fill the build's memory. */
const LARGEST_BYTES = 20_000_000;
const downloads = new Map<string, Promise<{ raw: string; type: string } | null>>();
/** Why a file gave nothing, by its URL. */
const failures = new Map<string, string>();
const warned = new Set<string>();

/**
 * Say, once per file, that an episode goes without its transcript or chapters
 * file, and why. Only for the caller whose answer the page keeps: a download
 * that failed may yet be retried.
 */
export function warnWithout(
  file: 'transcript' | 'chapters file',
  url: string,
  { title }: Episode,
  why = failures.get(url)
) {
  if (!why || warned.has(url)) {
    return;
  }
  warned.add(url);
  console.warn(
    `[starpod] Built "${title}" without its ${file}: ${url} ${why}. Build again to retry, or fix the file at your podcast host.`
  );
}

/** A response's text, or null once it is too large, however large it said it was. */
async function textWithinLimit(response: Response): Promise<string | null> {
  if (Number(response.headers.get('content-length')) > LARGEST_BYTES) {
    return null;
  }
  const reader = response.body?.getReader();
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  for (let read = await reader?.read(); read && !read.done; read = await reader!.read()) {
    bytes += read.value.length;
    if (bytes > LARGEST_BYTES) {
      void reader!.cancel();
      return null;
    }
    text += decoder.decode(read.value, { stream: true });
  }
  return text + decoder.decode();
}

/**
 * Download a transcript, or a chapters file, once per build. A transcript is
 * shared by the one on the page, its `.html.md` twin, and the live
 * transcript's timed lines. The deadline covers the whole request, body
 * included, so a stalled server can't hold up the build. Failures are not
 * remembered, so a later request can retry.
 */
export function fetchTranscriptText(
  url: string
): Promise<{ raw: string; type: string } | null> {
  let pending = downloads.get(url);
  if (!pending) {
    pending = (async () => {
      try {
        const response = await fetch(url, {
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
        });
        if (!response.ok) {
          failures.set(url, `answered ${response.status}`);
          return null;
        }
        const raw = await textWithinLimit(response);
        if (raw === null) {
          failures.set(url, `is larger than ${LARGEST_BYTES / 1_000_000} MB`);
          return null;
        }
        failures.delete(url);
        return { raw, type: response.headers.get('content-type') ?? '' };
      } catch (error) {
        failures.set(
          url,
          (error as { name?: unknown } | null)?.name === 'TimeoutError'
            ? `did not finish within ${FETCH_TIMEOUT_MS / 1000} seconds`
            : `could not be reached (${reason(error)})`
        );
        return null;
      }
    })();
    downloads.set(url, pending);
    void pending.then((result) => {
      if (!result) {
        downloads.delete(url);
      }
    });
  }
  return pending;
}

// Pages build one at a time, so downloads started from them run back to back:
// 125 transcripts at ~200ms each held a build up for ~25s. A few at once
// overlap that wait without crowding the feed's host.
const PREFETCH_CONCURRENCY = 8;

const prefetchQueue = new Set<string>();
let prefetchWorkers = 0;

/**
 * Queue every episode's feed transcript for download, a few at a time, so the
 * pages that render them later find the download done or under way. Routes
 * share one queue and one set of workers. Only for builds: in dev each page
 * fetches its own transcript when it is visited.
 */
export function prefetchTranscripts(episodes: Array<Episode>): void {
  if (import.meta.env.DEV) {
    return;
  }
  for (const { transcriptUrl } of episodes) {
    if (transcriptUrl && !downloads.has(transcriptUrl)) {
      prefetchQueue.add(transcriptUrl);
    }
  }
  while (prefetchWorkers < PREFETCH_CONCURRENCY && prefetchQueue.size) {
    prefetchWorkers += 1;
    void drainPrefetchQueue();
  }
}

async function drainPrefetchQueue() {
  for (const url of prefetchQueue) {
    prefetchQueue.delete(url);
    await fetchTranscriptText(url);
  }
  prefetchWorkers -= 1;
}

// Cache parsed transcripts by URL so the episode page and its `.html.md`
// counterpart don't parse the same transcript twice during a build.
const cache = new Map<string, Array<TranscriptParagraph> | null>();

/**
 * Fetch the transcript referenced by the episode's RSS `<podcast:transcript>`
 * tag and return it as an array of paragraphs (each with an optional start
 * time). Returns `null` when the episode has no RSS transcript, or when it
 * can't be fetched or parsed.
 */
export async function getRssTranscriptParagraphs(
  episode: Episode
): Promise<Array<TranscriptParagraph> | null> {
  const url = episode.transcriptUrl;
  if (!url) {
    return null;
  }

  const cached = cache.get(url);
  if (cached !== undefined) {
    return cached;
  }

  const download = await fetchTranscriptText(url);
  if (!download) {
    // Not cached: the download may succeed on a later request.
    return null;
  }
  let paragraphs: Array<TranscriptParagraph> | null;
  try {
    paragraphs = parseTranscript(download.raw, episode.transcriptType || download.type);
  } catch {
    // Downloaded but unusable (e.g. a JSON body of `null`): no transcript.
    paragraphs = null;
  }
  if (!paragraphs?.length) {
    failures.set(url, 'has no transcript Starpod can read');
  }
  cache.set(url, paragraphs);
  return paragraphs;
}

/**
 * Same as `getRssTranscriptParagraphs`, but joined into a single markdown/plain
 * text string (paragraphs separated by blank lines), each opening with the
 * `[HH:MM:SS]` it is spoken at, so a reader can cite the moment. Returns
 * `null` when no usable transcript is available.
 */
export async function getRssTranscriptText(
  episode: Episode
): Promise<string | null> {
  const paragraphs = await getRssTranscriptParagraphs(episode);
  // Cue text comes back decoded, so a transcript's escaped `&lt;img …&gt;` is
  // a real `<` by now: escape it again so the markdown can't carry HTML.
  return paragraphs?.length
    ? paragraphs
        .map(({ start, text }) => {
          const stamp = start === undefined ? '' : `[${clockTime(start)}] `;
          return `${stamp}${escapeHtml(text)}`;
        })
        .join('\n\n')
    : null;
}

/** `HH:MM:SS` of whole seconds, the form transcript timestamps are written in. */
function clockTime(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  const parts = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60];
  return parts.map((part) => String(part).padStart(2, '0')).join(':');
}

function parseTranscript(
  raw: string,
  type: string
): Array<TranscriptParagraph> | null {
  const lower = type.toLowerCase();

  if (lower.includes('json')) {
    let data: JsonTranscript;
    try {
      data = JSON.parse(raw);
    } catch {
      return null;
    }

    if (Array.isArray(data.segments) && data.segments.length > 0) {
      const segments: Array<{ text: string; start?: number }> = [];
      for (const segment of data.segments) {
        const { start, text } = readJsonSegment(segment);
        if (text) {
          segments.push({ text, start });
        }
      }
      if (segments.length > 0) {
        return groupSegments(segments);
      }
    }

    if (typeof data.text === 'string' && data.text.trim()) {
      return splitParagraphs(data.text);
    }

    return null;
  }

  if (lower.includes('html')) {
    const turns = readHtmlTurns(raw);
    return turns.length
      ? turns.map(({ text, time, speaker }, index) => ({
          start: time === undefined ? undefined : parseCueStart(time),
          // Named once, where they start to speak.
          text: speaker && speaker !== turns[index - 1]?.speaker ? `${speaker}: ${text}` : text
        }))
      : splitParagraphs(wordsOf(raw));
  }

  // A sign-in or error page in place of the captions.
  if (isWebPage(raw)) {
    return null;
  }

  // VTT or SRT: parse cue blocks, keeping each cue's start time so the
  // timestamps stay clickable, then group them like JSON segments.
  const cues = parseCues(raw);
  if (cues.length > 0) {
    return groupSegments(cues);
  }

  // Plain text (or unparseable cues): strip any leftover cue metadata and fall
  // back to paragraph splitting on blank lines. Timing isn't recoverable here.
  const stripped = stripCues(raw);
  return stripped ? splitParagraphs(stripped) : null;
}

// What a cue's markup looks like, in any case: a WebVTT class, italic, bold,
// underline, ruby, voice or language span (`<v Speaker>`, `<c.loud>`,
// `</i>`…), SRT's `<font color="…">`, a `<span>` or `<br>` some captioners
// write, or a timestamp (`<00:01:02.500>`). Anything else in angle brackets,
// like SRT's unescaped "x < 5 and y > 3", is text.
const CUE_TAG =
  /<\/?(?:[cibuv]|ruby|rt|lang|font|span|br)(?:\.[^\s<>]*)?(?:\s[^<>]*)?\/?>|<(?:\d+:)?\d{2}:\d{2}\.\d{3}>/gi;

/**
 * Parse WebVTT/SRT cue blocks into `{ start, text, speaker }` entries,
 * preserving the start time (in seconds) of each cue. Blocks without a `-->`
 * timing line (e.g. the `WEBVTT` header) are skipped.
 *
 * The text comes back plain, ready to render once: a WebVTT voice span
 * (`<v Speaker>…`) gives the speaker, every tag is dropped, and only then are
 * character references (`&amp;`, `&lt;`…) decoded, so escaped text can never
 * turn into a tag.
 */
export function parseCues(
  raw: string
): Array<{ text: string; start: number; speaker?: string }> {
  const cues: Array<{ text: string; start: number; speaker?: string }> = [];

  for (const block of raw.replace(/\r\n/g, '\n').split(/\n{2,}/)) {
    const lines = block
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    const timingIndex = lines.findIndex((line) => line.includes('-->'));
    if (timingIndex === -1) {
      continue;
    }

    const start = parseCueStart(lines[timingIndex]);
    // Cue text is everything after the timing line (the numeric index and any
    // cue identifier come before it).
    const markup = lines.slice(timingIndex + 1).join(' ').trim();
    const voice = markup.match(/^<v(?:\.[^\s>]*)?\s+([^>]+)>/)?.[1];
    const speaker = voice && decodeEntities(voice).trim();
    const text = decodeEntities(
      // A line break becomes a space; any other tag just goes.
      markup.replace(CUE_TAG, (tag) => (/^<br\b/i.test(tag) ? ' ' : ''))
    )
      .replace(/\s+/g, ' ')
      .trim();
    if (start !== undefined && text) {
      cues.push(speaker ? { text, start, speaker } : { text, start });
    }
  }

  return cues;
}

/**
 * The timed turns of an HTML transcript, for the live lines: none unless most
 * of them have a time, as the few that do would stand for all that was said.
 */
export function htmlCues(raw: string): Array<{ text: string; start: number; speaker?: string }> {
  const turns = readHtmlTurns(raw);
  const timed = turns.flatMap(({ text, time, speaker }) => {
    const start = time === undefined ? undefined : parseCueStart(time);
    return start === undefined ? [] : [{ text, start, speaker }];
  });
  return timed.length > turns.length / 2 ? timed : [];
}

/**
 * Parse the start timestamp from a cue's timing line, supporting
 * `HH:MM:SS.mmm` / `MM:SS.mmm` (VTT) and comma-delimited SRT milliseconds.
 */
function parseCueStart(timingLine: string): number | undefined {
  const startPart = timingLine.split('-->')[0];
  const match = startPart.match(/(?:(\d+):)?(\d{1,2}):(\d{2})(?:[.,](\d{1,3}))?/);
  if (!match) {
    return undefined;
  }

  const [, hours, minutes, seconds, milliseconds] = match;
  return (
    (hours ? Number(hours) * 3600 : 0) +
    Number(minutes) * 60 +
    Number(seconds) +
    (milliseconds ? Number(milliseconds) / 1000 : 0)
  );
}

/**
 * Group fine-grained transcript segments into readable paragraphs, breaking
 * once a paragraph reaches roughly `PARAGRAPH_TARGET_CHARS`. Each paragraph is
 * tagged with the start time of its first segment.
 */
function groupSegments(
  segments: Array<{ text: string; start?: number }>
): Array<TranscriptParagraph> {
  const paragraphs: Array<TranscriptParagraph> = [];
  let current = '';
  let start: number | undefined;

  for (const segment of segments) {
    if (!current) {
      start = segment.start;
    }
    current = current ? `${current} ${segment.text}` : segment.text;
    if (current.length >= PARAGRAPH_TARGET_CHARS) {
      paragraphs.push({ start, text: current });
      current = '';
    }
  }

  if (current) {
    paragraphs.push({ start, text: current });
  }

  return paragraphs;
}

function splitParagraphs(text: string): Array<TranscriptParagraph> {
  return text
    .split(/\n{2,}/)
    .map((paragraph) => paragraph.replace(/\s+/g, ' ').trim())
    .filter(Boolean)
    .map((paragraph) => ({ text: paragraph }));
}

/**
 * Remove WebVTT/SRT scaffolding (the `WEBVTT` header, numeric cue indexes, and
 * `00:00:00.000 --> 00:00:00.000` timing lines), leaving just the spoken text.
 */
function stripCues(raw: string): string {
  return raw
    .replace(/^WEBVTT.*$/gim, '')
    .replace(/^\d+\s*$/gm, '')
    .replace(/^.*-->.*$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
