import { compile } from 'html-to-text';

import { playTime } from './feed';

/** One paragraph of an HTML transcript, as its host wrote it. */
export interface HtmlTurn {
  text: string;
  /** Seconds, from its `<time>`; absent when it has none. */
  start?: number;
  speaker?: string;
}

/** A whole web page, rather than a transcript's own markup. */
export const isWebPage = (raw: string) =>
  /^(?:\s|<!--(?:(?!-->)[\s\S])*-->)*<(?:!doctype\s+html|html)\b/i.test(raw);

/** Whether a transcript is HTML. Some hosts send captions or plain text under that type. */
export const isHtml = (raw: string, type: string) =>
  /html/i.test(type) && /<[a-z][^<>]*>/i.test(raw) && !/\d[ \t]*-->[ \t]*\d/.test(raw);

// By default html-to-text runs these together, or marks them: "> ", " * ", capitals.
const PARAGRAPHS = ['blockquote', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'ol', 'tr', 'ul'];

const toText = compile({
  wordwrap: false,
  selectors: [
    { selector: 'a', options: { ignoreHref: true } },
    { selector: 'img', format: 'skip' },
    ...PARAGRAPHS.map((selector) => ({ selector, format: 'paragraph' })),
    { selector: 'td', format: 'inlineSurround', options: { suffix: ' ' } }
  ]
});

const wordsOf = (html: string) => toText(html).replace(/\s+/g, ' ').trim();

// What divides a transcript: a whole `<cite>` or `<time>`, or either end of a
// `<p>`. The limit on what a `<cite>` holds keeps one left open from reading a
// long file to its end. A quoted attribute may hold a `>`.
const MARK =
  /<(cite|time)\b(?:[^<>"']|"[^"]*"|'[^']*')*>([\s\S]{0,200}?)<\/\1\s*>|<(\/?)p\b(?:[^<>"']|"[^"]*"|'[^']*')*>/gi;

/**
 * The turns of an HTML transcript in the Podcast Namespace's form, which
 * Transistor and the Changelog write (the latter without times): `<cite>Ada:</cite>
 * <time>00:12</time> <p>Hello.</p>`. A `<cite>` speaks until the next one; a
 * `<time>` is its next paragraph's alone. All the words between them are
 * someone's, in a `<p>` or not. Inside a `<p>`, a `<cite>` without a colon is
 * a title being cited.
 */
export function readHtmlTurns(html: string): Array<HtmlTurn> {
  const turns: Array<HtmlTurn> = [];
  let speaker: string | undefined;
  let start: number | undefined;
  let inParagraph = false;
  let from = Math.max(0, html.search(/<\/head\s*>/i));

  const say = (to: number) => {
    for (const paragraph of toText(html.slice(from, to)).split(/\n{2,}/)) {
      const text = paragraph.replace(/\s+/g, ' ').trim();
      if (text) {
        turns.push({ text, start, speaker });
        start = undefined;
      }
    }
  };

  for (const { 0: found, 1: tag, 2: inner, 3: slash, index } of html.matchAll(MARK)) {
    if (!tag) {
      say(index);
      inParagraph = !slash;
    } else if (tag.toLowerCase() === 'cite') {
      const name = wordsOf(inner);
      if (inParagraph && !name.endsWith(':')) continue;
      say(index);
      speaker = name.replace(/\s*:$/, '') || undefined;
    } else {
      const seconds = playTime(wordsOf(inner));
      if (seconds === undefined) continue;
      say(index);
      start = seconds;
    }
    from = index + found.length;
  }
  say(html.length);
  return turns;
}
