import { compile } from 'html-to-text';

/** One paragraph of an HTML transcript, as its host wrote it. */
export interface HtmlTurn {
  text: string;
  /** What its `<time>` says, e.g. "00:12"; absent when it has none. */
  time?: string;
  speaker?: string;
}

/** A whole web page, rather than a transcript's own markup. */
export const isWebPage = (raw: string) => /^\s*<(?:!doctype\s+html|html)\b/i.test(raw);

const toText = compile({
  wordwrap: false,
  selectors: [
    { selector: 'a', options: { ignoreHref: true } },
    { selector: 'img', format: 'skip' }
  ]
});

/** Markup's words, a blank line between its blocks. */
export const wordsOf = (html: string) => toText(html).trim();

/**
 * The turns of an HTML transcript in the Podcast Namespace's form, which
 * Transistor and the Changelog write (the latter without times): `<cite>Ada:</cite>
 * <time>00:12</time> <p>Hello.</p>`. A `<cite>` speaks until the next one; a
 * `<time>` is its next paragraph's alone. A `<p>` may be left open, as HTML
 * allows. Empty when nothing is a `<p>`.
 */
export function readHtmlTurns(html: string): Array<HtmlTurn> {
  const turns: Array<HtmlTurn> = [];
  let speaker: string | undefined;
  let time: string | undefined;
  let open: { tag: string; from: number } | undefined;

  const close = (to: number) => {
    if (!open) return;
    const { tag, from } = open;
    open = undefined;
    const text = wordsOf(html.slice(from, to)).replace(/\s+/g, ' ');
    if (tag === 'cite') {
      speaker = text.replace(/\s*:$/, '') || undefined;
    } else if (tag === 'time') {
      time = text;
    } else if (text) {
      turns.push({ text, time, speaker });
      time = undefined;
    }
  };

  // One pass over the tags: looking ahead for each one's end would read a long
  // file again for every tag that has none.
  for (const { 0: found, 1: slash, 2: name, index } of html.matchAll(/<(\/?)(cite|time|p)\b[^<>]*>/gi)) {
    const tag = name.toLowerCase();
    if (slash) {
      if (tag === open?.tag) close(index);
    } else if (!open || tag === 'p') {
      if (open?.tag === 'p') close(index);
      open = { tag, from: index + found.length };
    }
  }
  if (open?.tag === 'p') close(html.length);
  return turns;
}
