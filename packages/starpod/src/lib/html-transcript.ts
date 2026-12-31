import { htmlToText } from 'html-to-text';

/** One paragraph of an HTML transcript, as its host wrote it. */
export interface HtmlTurn {
  text: string;
  /** What its `<time>` says, e.g. "00:12"; absent when it has none. */
  time?: string;
  speaker?: string;
}

/** A whole web page, rather than a transcript's own markup. */
export const isWebPage = (raw: string) => /^\s*<(?:!doctype\s+html|html)\b/i.test(raw);

/** Markup's words, a blank line between its blocks. */
export const wordsOf = (html: string) =>
  htmlToText(html, {
    wordwrap: false,
    selectors: [
      { selector: 'a', options: { ignoreHref: true } },
      { selector: 'img', format: 'skip' }
    ]
  }).trim();

/**
 * The turns of an HTML transcript in the Podcast Namespace's form, which
 * Transistor and the Changelog write (the latter without times): `<cite>Ada:</cite>
 * <time>00:12</time> <p>Hello.</p>`. A `<cite>` speaks until the next one; a
 * `<time>` is its next paragraph's alone. Empty when nothing is a `<p>`.
 */
export function readHtmlTurns(html: string): Array<HtmlTurn> {
  const turns: Array<HtmlTurn> = [];
  let speaker: string | undefined;
  let time: string | undefined;
  for (const [, tag, inner] of html.matchAll(/<(cite|time|p)\b[^>]*>(.*?)<\/\1\s*>/gis)) {
    const text = wordsOf(inner).replace(/\s+/g, ' ');
    if (tag.toLowerCase() === 'cite') {
      speaker = text.replace(/\s*:$/, '') || undefined;
    } else if (tag.toLowerCase() === 'time') {
      time = text;
    } else if (text) {
      turns.push({ text, time, speaker });
      time = undefined;
    }
  }
  return turns;
}
