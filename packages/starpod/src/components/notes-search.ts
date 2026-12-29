import { queryTerms, searchWords } from './explorer/query';
import type { PaletteEpisode } from './palette-episodes';

/** A stretch of a show-notes snippet; `mark` where it matched the search. */
export interface ExcerptPart {
  text: string;
  mark: boolean;
}

/** An episode whose show notes match a search, with the matching snippet. */
export interface NotesHit {
  slug: string;
  excerpt: Array<ExcerptPart>;
}

/** A show-notes result the palette shows: the episode and its snippet. */
export interface NotesMatch {
  episode: PaletteEpisode;
  excerpt: Array<ExcerptPart>;
}

/** A result's data: `locations` count the matched words in `content`. */
interface NotesData {
  url: string;
  excerpt: string;
  content: string;
  locations: Array<number>;
}

/** The part of Pagefind's browser module the palette uses. */
interface PagefindModule {
  options(options: { excerptLength?: number }): Promise<void>;
  init(): Promise<void>;
  destroy(): Promise<void>;
  search(
    query: string,
    options?: { filters?: { slug: { none: Array<string> } } }
  ): Promise<{
    results: Array<{ data(): Promise<NotesData> }>;
  } | null>;
}

export interface NotesSearch {
  search(query: string, exclude: Array<string>): Promise<Array<NotesHit>>;
}

/** Hits per search: as many as the palette shows. Results' data (url and
 * snippet) is loaded this many at a time, until there are enough. */
const TOP_RESULTS = 5;
/** Results whose data is loaded, at most: each is a request, and a word that
 * isn't there can fall back to one that is in every episode. */
const MOST_LOADED = 25;

let loading: Promise<NotesSearch | null> | undefined;

/**
 * The show-notes search, from the Pagefind index `astro build` writes to
 * `/pagefind/`. Loaded once for the visit when first wanted. Resolves to
 * null, without a request, under `astro dev` (which builds no index).
 * Rejects if the index fails to load; the next search asks for it again.
 */
export function loadNotesSearch(): Promise<NotesSearch | null> {
  if (import.meta.env.DEV) {
    return Promise.resolve(null);
  }
  loading ??= (async () => {
    const base = import.meta.env.BASE_URL.replace(/\/?$/, '/');
    const pagefind = (await import(
      /* @vite-ignore */ `${base}pagefind/pagefind.js`
    )) as PagefindModule;
    try {
      await pagefind.options({ excerptLength: 14 });
      await pagefind.init();
      // init() returns before the index loads. An empty search waits for
      // it, throws if pagefind-entry.json, the meta or the wasm failed,
      // and returns without fetching anything more.
      await pagefind.search('');
    } catch (error) {
      // It keeps a failed start, and would fail the next search with it.
      await pagefind.destroy();
      throw error;
    }
    return {
      search: (query: string, exclude: Array<string>) =>
        searchWith(pagefind, query, exclude)
    };
  })().catch((error) => {
    loading = undefined;
    throw error;
  });
  return loading;
}

/**
 * The episodes whose show notes match, best first, leaving out the
 * episodes (by slug) in `exclude`: those the instant search already found.
 * Pagefind leaves them out itself, so the hits it loads are all new.
 */
export async function searchNotes(
  query: string,
  exclude: Array<string>
): Promise<Array<NotesHit>> {
  const notes = query.trim() ? await loadNotesSearch() : null;
  return notes ? notes.search(query.trim(), exclude) : [];
}

/** A search of a loaded Pagefind index; each record carries its episode's
 * slug as the `slug` filter. Exported for tests. */
export async function searchWith(
  pagefind: Pick<PagefindModule, 'search'>,
  query: string,
  exclude: Array<string>
): Promise<Array<NotesHit>> {
  const found = await pagefind.search(
    query,
    exclude.length ? { filters: { slug: { none: exclude } } } : undefined
  );
  const results = (found?.results ?? []).slice(0, MOST_LOADED);
  const hits: Array<NotesHit> = [];
  for (let i = 0; i < results.length && hits.length < TOP_RESULTS; i += TOP_RESULTS) {
    const data = await Promise.all(
      results.slice(i, i + TOP_RESULTS).map((result) => result.data())
    );
    for (const { url, excerpt, content, locations } of data) {
      if (isClose(query, content, locations)) {
        hits.push({ slug: slugOf(url), excerpt: parseExcerpt(excerpt) });
      }
    }
  }
  return hits.slice(0, TOP_RESULTS);
}

/**
 * How much of a typed word, from its start, a marked one must share: enough
 * of it for "run" to answer "running" (3 letters of 7), since Pagefind
 * matches stems, and too much for "re" to answer "react".
 */
const SHARED = 0.42;

/**
 * A word without its common endings, for the stems too short for `SHARED`:
 * "using", "used" and "use" are all "us", "tries" is "try", "dying" and "die"
 * are "di". Only ever compared with another word's.
 */
const stem = (word: string) =>
  word
    .replace(/^(.)(?:ies|ied|ying)$/, '$1ie')
    .replace(/ie[sd]$/, 'y')
    .replace(/^(..+?)(?:ful)?(?:ness|ly)?$/, '$1')
    // (What is left keeps two letters, one of them a vowel: "sing", "bed".)
    .replace(/^((?:[^aeiouy]+[aeiouy]|[aeiouy].).*?)(?:ings?|(?<!e)ed|(?<!s)s)$/, '$1')
    .replace(/([bdfgmnprt])\1$/, '$1')
    .replace(/^(..+)e$/, '$1');

/**
 * Is a typed word really there? Where no indexed word starts with one,
 * Pagefind falls back to the longest that the typed word starts with, so
 * "asdfqwer" finds every "as". One close word is enough: a search with a
 * slip in it still finds what the rest of it names. (Every match is asked, as
 * the snippet has room for only some.)
 */
function isClose(query: string, content: string, locations: Array<number>): boolean {
  // (Counted as Pagefind counts them, which marks where words end itself in
  // languages that don't space them.)
  const words = content.split(content.includes('\u200B') ? '\u200B' : /\s+/);
  const found = searchWords(locations.map((at) => words[at]).join(' '));
  return queryTerms(query).some((term) =>
    found.some((word) => {
      let shared = 0;
      while (shared < term.length && term[shared] === word[shared]) {
        shared++;
      }
      return shared >= term.length * SHARED || stem(term) === stem(word);
    })
  );
}

/** `/<slug>` (perhaps under a base path, or with a trailing slash) → slug. */
function slugOf(url: string): string {
  return (
    url
      .replace(/[?#].*$/, '')
      .replace(/\/+$/, '')
      .split('/')
      .pop() ?? ''
  );
}

/**
 * Pagefind's excerpt is text with `<`, `>` escaped and the matches wrapped
 * in `<mark>`. Read it into parts rather than letting it near innerHTML.
 */
export function parseExcerpt(excerpt: string): Array<ExcerptPart> {
  const parts: Array<ExcerptPart> = [];
  let mark = false;
  for (const piece of excerpt.split(/(<mark>|<\/mark>)/)) {
    if (piece === '<mark>' || piece === '</mark>') {
      mark = piece === '<mark>';
      continue;
    }
    const text = piece.replace(/&lt;/g, '<').replace(/&gt;/g, '>');
    if (!text) {
      continue;
    }
    const last = parts.at(-1);
    if (last?.mark === mark) {
      last.text += text;
    } else {
      parts.push({ text, mark });
    }
  }
  return parts;
}

/**
 * The palette's "In show notes" rows: the show-notes hits whose episode the
 * instant search did not already find (any of its matches, not only those
 * shown), in Pagefind's order, up to `cap`. A hit for an episode the
 * palette does not know is left out.
 */
export function mergeNotes(
  instantMatches: Array<PaletteEpisode>,
  hits: Array<NotesHit>,
  bySlug: Map<string, PaletteEpisode>,
  cap: number
): Array<NotesMatch> {
  const seen = new Set(instantMatches.map((episode) => episode.id));
  const rows: Array<NotesMatch> = [];
  for (const hit of hits) {
    const episode = bySlug.get(hit.slug);
    if (!episode || seen.has(episode.id)) {
      continue;
    }
    seen.add(episode.id);
    rows.push({ episode, excerpt: hit.excerpt });
    if (rows.length === cap) {
      break;
    }
  }
  return rows;
}
