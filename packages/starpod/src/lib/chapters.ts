/**
 * An episode's chapters, from the first source that has them: the feed's
 * `<podcast:chapters>` JSON, its Podlove Simple Chapters, or a chapter list
 * written in the show notes. Server-only.
 */
import { htmlToText } from 'html-to-text';

import { chapterFrom } from './feed';
import type { Episode } from './rss';
import { NOT_TIME_OF_DAY } from './time-of-day';
import { fetchTranscriptText, warnWithout } from './transcript';

export interface Chapter {
  /** Seconds from the episode's start. */
  start: number;
  title: string;
  url?: string;
}

export interface EpisodeChapters {
  /** In order, two or more; or none. */
  chapters: Array<Chapter>;
  /** The show notes, without their chapter list when `chapters` says all it does. */
  notes: string;
}

/** In order, inside the episode, one to a start; a lone chapter is no list. */
function tidy(chapters: Array<Chapter>, duration: number): Array<Chapter> {
  const tidied = chapters
    .filter(
      ({ start, title }) =>
        title && start >= 0 && start < (duration || Infinity)
    )
    .sort((a, b) => a.start - b.start)
    .filter(({ start }, i, all) => start !== all[i - 1]?.start);
  return tidied.length > 1 ? tidied : [];
}

/**
 * A Podcasting 2.0 JSON chapters file, or null for anything else, such as one
 * whose every chapter lacks a time or a title. Chapters marked `toc: false`
 * are not for lists.
 */
export function parseJsonChapters(raw: string): Array<Chapter> | null {
  let file: { chapters?: unknown } | null;
  try {
    file = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!Array.isArray(file?.chapters)) {
    return null;
  }
  const listed = file.chapters.filter((chapter) => chapter?.toc !== false);
  const chapters = listed.flatMap((chapter) =>
    chapterFrom(chapter?.startTime, chapter?.title, chapter?.url)
  );
  return listed.length && !chapters.length ? null : chapters;
}

// A tag that ends one line of the notes and starts another.
const LINE_BREAK =
  /<\/?(?:article|blockquote|br|dd|div|dl|dt|h[1-6]|hr|li|ol|p|pre|section|table|td|tr|ul)\b[^>]*>/gi;

// `00:00 Title`, `(1:02:03) - Title`, `[01:18] Title`, `1. 00:00–01:30 Title`.
// Not a time of day (`10:30 am`).
const TIMED_LINE = new RegExp(
  String.raw`^(?:[-*•–—·▶►]\s*|\d+[.)]\s+)?[([]?\s*(?:(\d{1,2}):)?(\d{1,3}):([0-5]\d)(?![\d:])\s*(?:[-–—]\s*(?:\d{1,2}:)?\d{1,3}:[0-5]\d\s*)?[)\]]?${NOT_TIME_OF_DAY}[\s\-–—:|•·]*(\S.*)$`
);

const LONGEST_TITLE = 100;
/** A list that starts later than this has lost its beginning. */
const LATEST_FIRST = 5 * 60;

interface Line {
  /** Where its text sits in the notes. */
  from: number;
  to: number;
  html: string;
}

const plain = (html: string) =>
  html
    .replace(/<[^>]*>/g, '')
    .replace(/(?:\s|&nbsp;)+/gi, ' ')
    .trim();

function linesOf(notes: string): Array<Line> {
  // Notes with no blocks of their own are plain text.
  const separator = /<\/?(?:br|div|h[1-6]|li|p|td)\b/i.test(notes)
    ? LINE_BREAK
    : /\n/g;
  const lines: Array<Line> = [];
  let from = 0;
  const add = (to: number) => {
    const html = notes.slice(from, to);
    if (plain(html)) {
      lines.push({ from, to, html });
    }
  };
  for (const match of notes.matchAll(separator)) {
    add(match.index);
    from = match.index + match[0].length;
  }
  add(notes.length);
  return lines;
}

/** Whether cutting this out leaves what is around it well formed. */
function isWellFormed(html: string): boolean {
  const opened: Array<string> = [];
  const closed: Array<string> = [];
  for (const [, slash, name] of html.matchAll(/<(\/?)([a-z][\w-]*)[^>]*>/gi)) {
    const tag = name.toLowerCase();
    if (/^(?:br|hr|img|wbr)$/.test(tag)) {
      continue;
    }
    if (!slash) {
      opened.push(tag);
    } else if (opened.at(-1) === tag) {
      opened.pop();
    } else if (opened.length) {
      return false;
    } else {
      closed.push(tag);
    }
  }
  return opened.join() === closed.reverse().join();
}

/** A run of timed lines as chapters, or none unless it is surely a chapter list. */
function chapterList(run: Array<Line>, duration: number): Array<Chapter> {
  const chapters = run.map(({ html }) => {
    const [, hours, minutes, seconds] = plain(html).match(TIMED_LINE)!;
    const text = htmlToText(html, {
      selectors: [{ selector: 'a', options: { ignoreHref: true } }],
      wordwrap: false
    }).replace(/\s+/g, ' ');
    return {
      start: Number(hours ?? 0) * 3600 + Number(minutes) * 60 + Number(seconds),
      title: (text.trim().match(TIMED_LINE)?.[4] ?? '').replace(/(?<!\.)\.$/, '')
    };
  });
  const sure =
    chapters.length >= 3 &&
    chapters.every(
      ({ start, title }, i) =>
        start > (chapters[i - 1]?.start ?? -1) &&
        title.length > 0 &&
        title.length <= LONGEST_TITLE
    ) &&
    chapters.filter(({ title }) => /^["“”„«]/.test(title)).length <
      chapters.length / 2 &&
    chapters[0].start <= LATEST_FIRST &&
    chapters.at(-1)!.start >= duration / 2 &&
    chapters.at(-1)!.start < duration;
  return sure ? chapters : [];
}

/** Join what is left on either side of a cut, without the elements it emptied. */
function close(before: string, after: string): [string, string] {
  let [head, tail] = [before, after];
  for (;;) {
    head = head.replace(/(?:\s|<br\b[^>]*>)+$/i, '');
    tail = tail.replace(/^(?:\s|<br\b[^>]*>)+/i, '');
    const open = head.match(/<([a-z][\w-]*)\b[^>]*>$/i);
    const shut = tail.match(/^<\/([a-z][\w-]*)>/i);
    if (!open || open[1].toLowerCase() !== shut?.[1].toLowerCase()) {
      return [head, tail];
    }
    head = head.slice(0, open.index);
    tail = tail.slice(shut[0].length);
  }
}

const LONGEST_LABEL = 40;
const LINK = /<\/?a\b|<img\b|https?:|\bwww\./i;
const KNOWN_LABEL = /^\W*(?:chapters|time\s?stamps|key takeaways|in this episode)\W*$/i;

/**
 * The notes without a run of lines, nor the label that introduced it. A line
 * over the list that may say something else (a guest, a sponsor) stays.
 */
function without(notes: string, from: number, to: number): string {
  let [head, tail] = close(notes.slice(0, from), notes.slice(to));
  // The nearest label goes, and an "In this episode:" above it.
  for (const nearest of [true, false]) {
    const label = linesOf(head).at(-1);
    const text = label ? plain(label.html) : '';
    if (
      !label ||
      text.length > LONGEST_LABEL ||
      LINK.test(head.slice(label.from)) ||
      !(
        text.endsWith(':') ||
        (nearest &&
          (KNOWN_LABEL.test(text) || /<h[1-6]\b[^>]*>$/i.test(head.slice(0, label.from))))
      )
    ) {
      break;
    }
    // Anything but tags closing and paragraphs opening came between them.
    const between = head.slice(label.to).replace(/<\/[^>]*>|<p\b[^>]*>/gi, '');
    if (between.trim()) {
      break;
    }
    [head, tail] = close(head.slice(0, label.from), head.slice(label.to) + tail);
  }
  const rest = head + tail;
  // Words that stood on lines of their own may now share one.
  const joined = linesOf(rest).some(
    (line) =>
      line.from < head.length &&
      line.to > head.length &&
      plain(rest.slice(line.from, head.length)) &&
      plain(rest.slice(head.length, line.to))
  );
  const gap = /<\w/.test(notes) ? '<br><br>' : '\n\n';
  return head + (joined ? gap : '') + tail;
}

/**
 * The chapter list in the show notes: three or more lines in a row that open
 * with a timestamp, in order, from the episode's first minutes into its
 * second half, each with a short title, most of them not quotations. When two runs
 * of lines qualify, neither is surely it. Lines like that are also how notes
 * give quotes and highlights, so anything short of this is left as notes.
 * The notes keep a list with a link in it, which the chapters would lose.
 */
export function findNotesChapters(
  notes: string,
  duration: number
): EpisodeChapters {
  const runs: Array<Array<Line>> = [[]];
  for (const line of linesOf(notes)) {
    if (TIMED_LINE.test(plain(line.html))) {
      runs.at(-1)!.push(line);
    } else {
      runs.push([]);
    }
  }
  const found = runs.flatMap((run) => {
    const chapters = run.length ? chapterList(run, duration) : [];
    const [from, to] = [run[0]?.from, run.at(-1)?.to];
    return chapters.length && isWellFormed(notes.slice(from, to))
      ? [{ chapters, from, to: to! }]
      : [];
  });
  if (found.length !== 1) {
    return { chapters: [], notes };
  }
  const [{ chapters, from, to }] = found;
  const linked =
    LINK.test(notes.slice(from, to)) ||
    // Inside a link that opened before it.
    [...notes.slice(0, from).matchAll(/<(\/?)a\b/gi)].at(-1)?.[1] === '';
  return { chapters, notes: linked ? notes : without(notes, from, to) };
}

async function readChapters(episode: Episode): Promise<EpisodeChapters> {
  const { chapters: feed, content, duration } = episode;
  const list = findNotesChapters(content, duration);
  const file = feed?.url ? await fetchTranscriptText(feed.url) : null;
  const inFile = file && parseJsonChapters(file.raw);
  if (feed?.url && !inFile) {
    warnWithout(
      'chapters file',
      feed.url,
      episode,
      file ? 'has no JSON chapters with a start time and a title' : undefined
    );
  } else if (feed?.url && inFile && inFile.length > 1 && !tidy(inFile, duration).length) {
    warnWithout(
      'chapters file',
      feed.url,
      episode,
      'has fewer than two chapters that start at different times within the episode'
    );
  }
  for (const found of [inFile ?? [], feed?.inline ?? []]) {
    const chapters = tidy(found, duration);
    if (chapters.length) {
      const titles = new Set(chapters.map(({ title }) => title));
      const repeats = list.chapters.every(({ title }) => titles.has(title));
      return { chapters, notes: repeats ? list.notes : content };
    }
  }
  return list;
}

// Read once per build, a failed download included: the page and its data ask
// for the same episode, and a dead host answers each only after the timeout.
// By slug: a feed can give two episodes one guid.
const read = new Map<string, Promise<EpisodeChapters>>();

export function getEpisodeChapters(episode: Episode): Promise<EpisodeChapters> {
  let pending = read.get(episode.episodeSlug);
  if (!pending) {
    pending = readChapters(episode);
    read.set(episode.episodeSlug, pending);
  }
  return pending;
}

const PREFETCH_CONCURRENCY = 8;

/** Read the feed's chapter files a few at a time, ahead of the pages that show them. */
export function prefetchChapters(episodes: Array<Episode>) {
  if (import.meta.env.DEV) {
    return;
  }
  const waiting = episodes
    .filter(({ chapters, episodeSlug }) => chapters?.url && !read.has(episodeSlug))
    .values();
  const work = async () => {
    for (const episode of waiting) {
      await getEpisodeChapters(episode);
    }
  };
  for (let i = 0; i < PREFETCH_CONCURRENCY; i++) {
    void work();
  }
}
