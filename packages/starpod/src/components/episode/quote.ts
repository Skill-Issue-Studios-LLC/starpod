/**
 * Quotes from a transcript, of either kind: which words, and when they are
 * said. The times are the transcript's own: its timestamp chips, and within a
 * long turn, the timed lines the live script performs (lib/cues.ts).
 */
import type { TranscriptCue } from '../../lib/cues';
import type { Moment } from '../../lib/moment';

/** A stretch of transcript, and when it starts. */
export interface Line {
  el: HTMLElement;
  start: number;
}

export interface Quote {
  moment: Moment;
  text: string;
}

/**
 * Every line, in the order shown: one opened by a timestamp starts then, and
 * an untimed one after it goes on from it, so it has the same start. Before
 * any timestamp, that is the episode's.
 */
export function linesOf(root: HTMLElement): Array<Line> {
  const lines: Array<Line> = [];
  let timed: HTMLElement | undefined;
  for (const found of root.querySelectorAll<HTMLElement>('p, li, [data-seek]')) {
    const last = lines.at(-1);
    if (found.dataset.seek === undefined) {
      // A list item around paragraphs has no words of its own.
      if (found.firstElementChild?.tagName !== 'P') {
        lines.push({ el: found, start: last?.start ?? 0 });
      }
      continue;
    }
    const el = found.closest<HTMLElement>('p, li') ?? found.parentElement!;
    if (el !== timed) {
      timed = el;
      if (last?.el === el) {
        lines.pop();
      }
      lines.push({ el, start: Number(found.dataset.seek) });
    }
  }
  return lines;
}

/** What holds a line's words: a turn's, apart from its head, or all of a line. */
const WORDS = '.ep-turn-text, p:not(.ep-turn), li';

/** The words of `el` in `range`, without its timestamps or the items set inside it. */
function wordsOf(el: HTMLElement, range: Range): string {
  const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let words = '';
  while (texts.nextNode()) {
    const text = texts.currentNode as Text;
    if (
      range.intersectsNode(text) &&
      text.parentElement!.closest('button, .ep-turn-text, p, li') === el
    ) {
      words += text.data.slice(
        text === range.startContainer ? range.startOffset : 0,
        text === range.endContainer ? range.endOffset : undefined
      );
    }
  }
  return words.replace(/\s+/g, ' ').trim();
}

const letters = (text: string) => text.replace(/\s/g, '').length;

/** The part of `range` inside `el`. */
function within(range: Range, el: HTMLElement): Range {
  const part = document.createRange();
  part.selectNodeContents(el);
  if (part.compareBoundaryPoints(Range.START_TO_START, range) < 0) {
    part.setStart(range.startContainer, range.startOffset);
  }
  if (part.compareBoundaryPoints(Range.END_TO_END, range) > 0) {
    part.setEnd(range.endContainer, range.endOffset);
  }
  return part;
}

const holds = (line: Line, el: Element) =>
  line.el === el ||
  Boolean(line.el.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING);

/** The index of the line `el` belongs to: its own, or the last before it. */
function lineIndex(lines: Array<Line>, el: Element) {
  let low = 0;
  let high = lines.length - 1;
  let found = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (holds(lines[mid]!, el)) {
      found = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return found;
}

/** When the first later line starts. Quick lines can share one second. */
const nextStart = (lines: Array<Line>, index: number) => {
  const start = lines[index]?.start ?? 0;
  return lines.slice(index + 1).find((line) => line.start > start)?.start;
};

/**
 * The timed lines said during a turn, each with when it starts and ends and
 * the share of the turn's words (0 to 1) it runs from and to.
 */
function spoken(cues: Array<TranscriptCue>, start: number, end = Infinity) {
  const said = cues.filter((cue) => cue.s >= start && cue.s < end);
  const total = said.reduce((sum, cue) => sum + letters(cue.t), 0);
  let passed = 0;
  return said.map((cue, index) => {
    const from = passed / total;
    passed += letters(cue.t);
    return { start: cue.s, next: said[index + 1]?.s ?? end, from, to: passed / total };
  });
}

/**
 * The quote a range over the transcript makes, or null when it holds no words.
 * The last line of the transcript runs to the end of the episode, `length`.
 */
export function quoteFrom(
  root: HTMLElement,
  range: Range,
  cues: Array<TranscriptCue> = [],
  length = Infinity
): Quote | null {
  const parts = Array.from(root.querySelectorAll<HTMLElement>(WORDS))
    .filter((el) => range.intersectsNode(el))
    .map((el) => ({ el, part: within(range, el), text: wordsOf(el, range) }))
    .filter((part) => part.text);
  const first = parts[0];
  const last = parts.at(-1);
  if (!first || !last) {
    return null;
  }
  const lines = linesOf(root);

  // Where in its line one end of the quote falls. A long turn is timed more
  // finely by the live script's lines, found by how far through its words
  // that is.
  const locate = ({ el, part }: typeof first, edge: 'start' | 'end') => {
    const index = lineIndex(lines, el);
    const start = lines[index]?.start ?? 0;
    const next = nextStart(lines, index);
    if (el.closest('[data-long]')) {
      const before = document.createRange();
      before.selectNodeContents(el);
      if (edge === 'start') {
        before.setEnd(part.startContainer, part.startOffset);
      } else {
        before.setEnd(part.endContainer, part.endOffset);
      }
      const passed = letters(before.toString()) - (edge === 'end' ? 1 : 0);
      const share = passed / letters(el.textContent!);
      const cue = spoken(cues, start, next).find(({ to }) => share < to);
      if (cue) {
        return cue;
      }
    }
    return { start, next };
  };

  const start = Math.floor(locate(first, 'start').start);
  // Timestamps are whole seconds, rounded down: a second more hears it out.
  const { next = Infinity, start: said } = locate(last, 'end');
  let end = Math.floor(next) + 1;
  // The last line has no next one, and ends with the episode. Of a line in
  // the episode's last second that would say what a quote of the line before
  // does, so it says a second more: the file ends first.
  if (!Number.isFinite(next) && length > said) {
    end = Math.max(Math.ceil(length), Math.floor(said) + 2);
  }
  return {
    moment: Number.isFinite(end) && end > start ? { start, end } : { start },
    text: parts.map((part) => part.text).join(' ')
  };
}

/** The lines a link's moment covers: the one under way at its start, up to its end. */
export function quotedLines(lines: Array<Line>, { start, end }: Moment): Array<Line> {
  const from = lines.filter((line) => line.start <= start).at(-1)?.start;
  return from === undefined
    ? []
    : lines.filter(
        (line) =>
          line.start === from ||
          (end !== undefined && line.start > from && line.start < end - 1)
      );
}

/** The place in `el` that has `count` letters before it. */
function letterAt(el: HTMLElement, count: number): [Node, number] {
  const texts = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let left = count;
  let node: Node = el;
  while (texts.nextNode()) {
    node = texts.currentNode;
    const text = node.textContent!;
    for (let at = 0; at < text.length; at++) {
      if (/\S/.test(text[at]!) && left-- === 0) {
        return [node, at];
      }
    }
  }
  return [node, node.textContent!.length];
}

/** The words of a long turn that a moment covers: its timed lines, as a range. */
export function quotedWords(
  lines: Array<Line>,
  line: Line,
  { start, end = Infinity }: Moment,
  cues: Array<TranscriptCue>
): Range | null {
  const words = line.el.querySelector<HTMLElement>(':scope[data-long] > .ep-turn-text');
  if (!words) {
    return null;
  }
  const said = spoken(cues, line.start, nextStart(lines, lines.indexOf(line))).filter(
    // From the second named: over within it, or still under way after it.
    (cue) =>
      (cue.start >= start || Math.floor(cue.next) > start) &&
      cue.start < Math.max(end - 1, start + 1)
  );
  if (!said.length) {
    return null;
  }
  const total = letters(words.textContent!);
  const range = document.createRange();
  range.setStart(...letterAt(words, Math.round(said[0]!.from * total)));
  const [node, at] = letterAt(words, Math.round(said.at(-1)!.to * total) - 1);
  range.setEnd(node, at + 1);
  return range;
}
