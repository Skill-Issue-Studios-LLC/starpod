import type { TranscriptCue } from '../lib/cues';
import {
  episodesOf,
  shardsFor,
  slicesSaying,
  type TranscriptManifest
} from '../lib/transcript-index';
import {
  longEnough,
  queryTerms,
  splitWords,
  termRanges
} from './explorer/query';
import { fetchCues } from './media/cue-cache';
import type { ExcerptPart } from './notes-search';
import type { PaletteEpisode } from './palette-episodes';

/** A moment in an episode where the search was said. */
export interface SpokenHit {
  episode: PaletteEpisode;
  /** When the line starts, in whole seconds. */
  seconds: number;
  /** Who says it, where the transcript names speakers. */
  speaker?: string;
  line: Array<ExcerptPart>;
}

export interface SpokenAnswer {
  hits: Array<SpokenHit>;
  /** Set when there are no hits because too many episodes say the words to
   * list, or to read. */
  tooMany?: true;
}

/** Episodes shown, each with one line. */
const MOST_HITS = 5;
/** Cue files read per search, at most: each is an episode's whole
 * transcript, about 20 KB gzipped. */
const MOST_READ = 8;
/** Letters kept before a line's first match, so that a snippet cut to two
 * short lines still shows it. */
const LEAD = 40;

const NONE: SpokenAnswer = { hits: [] };
const TOO_MANY: SpokenAnswer = { hits: [], tooMany: true };

const INDEX = `${import.meta.env.BASE_URL.replace(/\/?$/, '/')}transcript-index/`;

let manifest: TranscriptManifest | undefined;
const shards = new Map<string, string>();
const cues = new Map<string, Array<TranscriptCue>>();

async function get(file: string, signal: AbortSignal): Promise<Response> {
  const response = await fetch(`${INDEX}${file}`, { signal });
  if (!response.ok) {
    // A deploy since the manifest loaded renames the shards.
    manifest = undefined;
    throw new Error(`transcript-index/${file}: ${response.status}`);
  }
  return response;
}

/** Kept only once it lands, so a search that is canceled leaves nothing
 * half loaded for the next. */
async function kept<T>(
  memory: Map<string, T>,
  key: string,
  load: () => Promise<T>
): Promise<T> {
  const had = memory.get(key);
  if (had !== undefined) {
    return had;
  }
  const landed = await load();
  memory.set(key, landed);
  return landed;
}

/**
 * The moments where the words of a query are said together, in one line of
 * an episode's transcript. The index `astro build` writes to
 * `/transcript-index/` names the episodes that say every word near the
 * others; the lines come from the cue files of those that do so most.
 * One that is not among `episodes`, because the site was deployed since they
 * loaded, is left out. Finds nothing, without a request, under `astro dev`,
 * which builds no index. Rejects if the index fails to load, or if a cue file
 * does and the others hold no match.
 */
export async function searchTranscripts(
  query: string,
  episodes: Array<PaletteEpisode>,
  signal: AbortSignal
): Promise<SpokenAnswer> {
  const terms = [...new Set(queryTerms(query))];
  // A lone letter starts words in every episode: it is looked for in the
  // lines, and not worth its shards.
  const indexed = terms.filter(longEnough);
  if (import.meta.env.DEV || !indexed.length) {
    return NONE;
  }

  const index: TranscriptManifest = (manifest ??= await (
    await get('index.json', signal)
  ).json());
  // One word that most episodes say is no answer; with another, it narrows.
  const most =
    indexed.length === 1
      ? Math.max(MOST_HITS, index.transcribed / 2)
      : Infinity;
  const said = await Promise.all(
    indexed.map(async (term) =>
      slicesSaying(
        term,
        await Promise.all(
          shardsFor(index, term).map((file) =>
            kept(shards, file, async () => (await get(file, signal)).text())
          )
        ),
        most
      )
    )
  );
  const [first, ...others] = said.filter((slices) => slices !== undefined);
  if (!first) {
    return TOO_MANY;
  }
  const together = episodesOf(
    [...first].filter((slice) => others.every((slices) => slices.has(slice)))
  );
  if (together.size > most) {
    return TOO_MANY;
  }
  // Those that say them in the most places first, then the newest.
  const bySlug = new Map(
    episodes.map((episode) => [episode.episodeSlug, episode])
  );
  // (Episodes with one title can share a slug, and so a page.)
  const candidates = [
    ...new Set(
      [...together]
        .sort(([a, inA], [b, inB]) => inB - inA || a - b)
        .flatMap(([number]) => bySlug.get(index.episodes[number]!) ?? [])
    )
  ];

  const found: Array<{ hit: SpokenHit; closeness: number }> = [];
  let unread: { error: unknown } | undefined;
  const read = async (some: Array<PaletteEpisode>) => {
    const lines = await Promise.all(
      some.map(async (episode) => {
        const slug = episode.episodeSlug;
        // One episode's failure is not the others'.
        const lines = await kept(cues, slug, () =>
          fetchCues(slug, signal)
        ).catch((error): Array<TranscriptCue> => {
          unread = { error };
          return [];
        });
        const line = closestLine(lines, terms);
        return line && { episode, ...line };
      })
    );
    for (const line of lines) {
      if (line) {
        const { episode, cue, closeness } = line;
        found.push({
          closeness,
          hit: {
            episode,
            seconds: Math.floor(cue.s),
            speaker: cue.n,
            line: markLine(cue.t, query)
          }
        });
      }
    }
  };
  await read(candidates.slice(0, MOST_HITS));
  if (found.length < MOST_HITS) {
    await read(candidates.slice(MOST_HITS, MOST_READ));
  }
  if (!found.length && unread) {
    throw unread.error;
  }
  if (!found.length && candidates.length > MOST_READ) {
    return TOO_MANY;
  }
  return {
    hits: found
      .sort((a, b) => b.closeness - a.closeness)
      .slice(0, MOST_HITS)
      .map(({ hit }) => hit)
  };
}

/**
 * The line that says every term, and how closely: 2 for the words as typed,
 * one after another; 1 for those words anywhere in the line; 0 when a term
 * only starts a longer word. The first of the closest.
 */
function closestLine(
  lines: Array<TranscriptCue>,
  terms: Array<string>
): { cue: TranscriptCue; closeness: number } | undefined {
  const phrase = ` ${terms.join(' ')} `;
  let closest: { cue: TranscriptCue; closeness: number } | undefined;
  for (const cue of lines) {
    const words = splitWords(cue.t);
    if (!terms.every((term) => words.some((word) => word.startsWith(term)))) {
      continue;
    }
    const closeness = ` ${queryTerms(cue.t).join(' ')} `.includes(phrase)
      ? 2
      : terms.every((term) => words.includes(term))
        ? 1
        : 0;
    if (!closest || closeness > closest.closeness) {
      closest = { cue, closeness };
    }
    if (closeness === 2) {
      break;
    }
  }
  return closest;
}

/** A line as the palette shows it: the words that matched marked, whole, and
 * a long opening before the first of them cut. */
export function markLine(text: string, query: string): Array<ExcerptPart> {
  const parts: Array<ExcerptPart> = [];
  const ranges = termRanges(text, query);
  const first = ranges[0]?.[0] ?? 0;
  let at = 0;
  const cut = first > LEAD ? text.indexOf(' ', first - LEAD) + 1 : 0;
  if (cut > 0 && cut <= first) {
    at = cut;
    parts.push({ text: '…', mark: false });
  }
  const add = (end: number, mark: boolean) => {
    if (end <= at) {
      return;
    }
    const last = parts.at(-1);
    if (last?.mark === mark) {
      last.text += text.slice(at, end);
    } else {
      parts.push({ text: text.slice(at, end), mark });
    }
    at = end;
  };
  for (const [start, end] of ranges) {
    add(start, false);
    add(end + /^[\p{L}\p{M}\p{N}_]*/u.exec(text.slice(end))![0].length, true);
  }
  add(text.length, false);
  return parts;
}
