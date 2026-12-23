/**
 * The index behind the search palette's "Said in episodes": which slices of
 * which episodes say a word. It holds no text and no times, which the
 * episodes' cue files already have. The build writes it and the browser reads
 * it, so both sides of the format live here.
 *
 * Every word is in one alphabetical list, cut into shards of about
 * SHARD_SIZE, with a manifest of the word each shard starts with. A shard is
 * a line per word:
 *
 *   <letters shared with the word above, base 36><the rest> <slices>
 *
 * Each episode's transcript is SLICES runs of lines, so that words said an
 * hour apart are told from words said together. Slice `s` of episode `e` is
 * number `e * SLICES + s`; a word's are written as the gaps between them, in
 * printable characters (see `writeSlices`). Text rather than bytes, because
 * hosts compress text. A word said in nearly every episode narrows nothing
 * down, and would take most of the space: it is listed with no slices.
 */
import { splitWords } from '../components/explorer/query';

export interface TranscriptManifest {
  /** How many episodes `/api/palette.json` listed: an episode's number in
   * the index is its place there. */
  episodes: number;
  /** How many of them have a transcript. */
  transcribed: number;
  /** Each shard's first word and file name, in order. */
  shards: Array<[first: string, file: string]>;
}

/** Characters per shard: about 11 KB gzipped, one or two to a typed word. */
const SHARD_SIZE = 16_000;
const MOST_SHARED = 35;

export const SLICES = 8;

/** Said in more episodes than this share, a word is not worth its slices.
 * (In a handful of episodes, every one can still be listed.) */
const NEARLY_ALL = 0.8;
const HANDFUL = 5;

// '!' to '~'. A gap ends in one of the first ONES characters, its ones; the
// rest, before it, each add a multiple of ONES.
const FIRST_CODE = 33;
const ONES = 64;
const MOST_ONES = 126 - FIRST_CODE - ONES + 1;

/** `slices` in ascending order. */
function writeSlices(slices: Array<number>): string {
  let out = '';
  let next = 0;
  for (const slice of slices) {
    let gap = slice - next;
    while (gap >= ONES) {
      const times = Math.min(Math.floor(gap / ONES), MOST_ONES);
      out += String.fromCharCode(FIRST_CODE + ONES + times - 1);
      gap -= times * ONES;
    }
    out += String.fromCharCode(FIRST_CODE + gap);
    next = slice + 1;
  }
  return out;
}

function readSlices(text: string): Array<number> {
  const slices: Array<number> = [];
  let next = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i) - FIRST_CODE;
    if (code >= ONES) {
      next += (code - ONES + 1) * ONES;
    } else {
      slices.push(next + code);
      next += code + 1;
    }
  }
  return slices;
}

function sharedLetters(word: string, previous: string): number {
  let shared = 0;
  while (
    shared < MOST_SHARED &&
    shared < word.length &&
    word[shared] === previous[shared]
  ) {
    shared++;
  }
  // Half a surrogate pair does not survive UTF-8.
  return /[\uDC00-\uDFFF]/.test(word[shared] ?? '') ? shared - 1 : shared;
}

/**
 * The shards for a list of transcripts, each the lines of the episode at
 * that place in `/api/palette.json` (empty when it has none).
 */
export function writeShards(
  transcripts: Array<Array<string>>
): Array<{ first: string; text: string }> {
  const index = new Map<string, Array<number>>();
  // Speech repeats itself, so splitting each form once saves most of the work.
  const split = new Map<string, Array<string>>();
  transcripts.forEach((lines, episode) =>
    lines.forEach((line, i) => {
      const slice = episode * SLICES + Math.floor((i * SLICES) / lines.length);
      for (const raw of line.split(/\s+/u)) {
        let words = split.get(raw);
        if (!words) {
          split.set(raw, (words = splitWords(raw)));
        }
        for (const word of words) {
          const slices = index.get(word);
          if (!slices) {
            index.set(word, [slice]);
          } else if (slices.at(-1) !== slice) {
            slices.push(slice);
          }
        }
      }
    })
  );
  const transcribed = transcripts.filter((lines) => lines.length).length;
  const most = Math.max(HANDFUL, transcribed * NEARLY_ALL);

  const shards: Array<{ first: string; text: string }> = [];
  let previous = '';
  for (const word of [...index.keys()].sort()) {
    let shard = shards.at(-1);
    if (!shard || shard.text.length >= SHARD_SIZE) {
      shards.push((shard = { first: word, text: '' }));
      previous = '';
    }
    const shared = sharedLetters(word, previous);
    const slices = index.get(word)!;
    const listed = episodesOf(slices).size > most ? [] : slices;
    shard.text += `${shared.toString(36)}${word.slice(shared)} ${writeSlices(listed)}\n`;
    previous = word;
  }
  return shards;
}

/** The shards that hold the words a typed term starts. */
export function shardsFor(
  { shards }: TranscriptManifest,
  term: string
): Array<string> {
  return shards
    .filter(([first], i) => {
      const next = shards[i + 1]?.[0];
      return (
        (first <= term || first.startsWith(term)) &&
        (next === undefined || next > term)
      );
    })
    .map(([, file]) => file);
}

/** The episodes a set of slices are of, each with how many of its slices
 * are among them. */
export function episodesOf(slices: Iterable<number>): Map<number, number> {
  const episodes = new Map<number, number>();
  for (const slice of slices) {
    const episode = Math.floor(slice / SLICES);
    episodes.set(episode, (episodes.get(episode) ?? 0) + 1);
  }
  return episodes;
}

/**
 * The slices that say a word the term starts, from its shards. When more than
 * `most` episodes do ("bun" starts "bunch"), those that say the term itself;
 * undefined when nearly every episode says that too, or none does.
 */
export function slicesSaying(
  term: string,
  shards: Array<string>,
  most = Infinity
): Set<number> | undefined {
  const said = new Set<number>();
  let exact: Array<number> = [];
  let common = false;
  for (const shard of shards) {
    let word = '';
    for (const line of shard.split('\n')) {
      const space = line.indexOf(' ');
      if (space < 0) {
        continue;
      }
      word = word.slice(0, parseInt(line[0]!, 36)) + line.slice(1, space);
      if (word.startsWith(term)) {
        const slices = readSlices(line.slice(space + 1));
        common ||= !slices.length;
        if (word === term) {
          exact = slices;
        }
        slices.forEach((slice) => said.add(slice));
      }
    }
  }
  if (!common && episodesOf(said).size <= most) {
    return said;
  }
  return exact.length ? new Set(exact) : undefined;
}
