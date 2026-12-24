import type { TranscriptCue } from './cues';

/** What was being said when a listener stopped, and where it starts. */
export interface LeftOff {
  /** Seconds: the start of the first line. */
  at: number;
  lines: Array<Pick<TranscriptCue, 't' | 'n' | 'v'>>;
}

interface Phrase extends TranscriptCue {
  /** `s` is the transcript's own, not worked out within a long line. */
  timed: boolean;
}

/** Characters that are enough to find the thread again. */
const ENOUGH = 70;
/** As many as are read at a glance: a sentence or two. */
const MOST = 160;
/** Anything shorter is an "Uh huh", which says nothing about the thread. */
const ASIDE = 25;
/** Speech from longer before the stop than this is not what it broke off. */
const REACH_SECONDS = 30;
/** A sentence that began this close to the stop was hardly heard. */
const HEARD_SECONDS = 2;
/** Worked-out starts can be late, so playing from one begins this much sooner. */
const LEAD_SECONDS = 1;

const SENTENCES = /.+?(?:[.!?…]["”’)]*(?=\s|$)|$)/g;
/** Transcripts without punctuation run on: those break between words. */
const PIECES = /.{1,140}(?:\s|$)|\S+/g;
const ENDS = /[.!?…]["”’)]*$/;

/** Does a line of `speaker` go on with the sentence `before` broke off? */
const continues = (before: Phrase | undefined, speaker: string | undefined) =>
  Boolean(before && before.n === speaker && !ENDS.test(before.t));

/** Every phrase begun before `seconds`, asides left out. */
function phrasesBefore(cues: Array<TranscriptCue>, seconds: number): Array<Phrase> {
  const heard = seconds - HEARD_SECONDS;
  const phrases: Array<Phrase> = [];
  cues.forEach((cue, index) => {
    if (cue.s > heard || (cue.t.length < ASIDE && !continues(phrases.at(-1), cue.n))) {
      return;
    }
    // Speech runs at some 15 characters a second; a pause may follow it.
    const span = Math.min((cues[index + 1]?.s ?? Infinity) - cue.s, cue.t.length / 12);
    let offset = 0;
    for (const part of (cue.t.match(SENTENCES) ?? []).flatMap((it) => it.match(PIECES) ?? [])) {
      const s = cue.s + (span * offset) / cue.t.length;
      if (s <= heard && part.trim()) {
        phrases.push({ ...cue, s, t: part.trim(), timed: offset === 0 });
      }
      offset += part.length;
    }
  });
  return phrases;
}

/**
 * The last sentence or two said before `seconds`. Null when nothing was said
 * around there. `cues` are in order of time.
 */
export function leftOff(cues: Array<TranscriptCue>, seconds: number): LeftOff | null {
  const said = phrasesBefore(cues, seconds);
  let from = said.length;
  let length = 0;
  let turns = 0;
  while (from > 0 && said[from - 1]!.s >= seconds - REACH_SECONDS) {
    const first = said[from];
    const before = said[from - 1]!;
    const complete = first?.timed && !continues(before, first.n) && length >= ENOUGH;
    const turn = !first || before.n !== first.n ? 1 : 0;
    if (complete || (first && (length + before.t.length > MOST || turns + turn > 2))) {
      break;
    }
    length += before.t.length;
    turns += turn;
    from -= 1;
  }
  const first = said[from];
  if (!first || length < ASIDE) {
    return null;
  }

  const lines: LeftOff['lines'] = [];
  for (const { n, t, v } of said.slice(from)) {
    const last = lines.at(-1);
    if (last && last.n === n) {
      last.t += ` ${t}`;
    } else {
      lines.push({ t, n, v });
    }
  }
  if (continues(said[from - 1], first.n)) {
    lines[0]!.t = `… ${lines[0]!.t}`;
  }
  return { at: first.timed ? first.s : Math.max(0, first.s - LEAD_SECONDS), lines };
}
