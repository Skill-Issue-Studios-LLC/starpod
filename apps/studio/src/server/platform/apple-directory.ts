import * as v from 'valibot';

import type { Directory, ListedShow } from './types';

// An entry as Apple's search and lookup give it. What isn't a podcast (a
// lookup finds apps too) has no collection, and is left out.
const Entry = v.pipe(
  v.object({
    collectionId: v.number(),
    collectionName: v.string(),
    artistName: v.optional(v.string()),
    artworkUrl100: v.optional(v.string()),
    feedUrl: v.optional(v.string())
  }),
  v.transform(
    (entry): ListedShow => ({
      appleId: String(entry.collectionId),
      title: entry.collectionName,
      ...(entry.artistName && { author: entry.artistName }),
      ...(entry.artworkUrl100 && { artwork: entry.artworkUrl100 }),
      ...(entry.feedUrl && { feedUrl: entry.feedUrl })
    })
  )
);

const Answer = v.object({ results: v.array(v.fallback(v.nullable(Entry), null)) });

async function ask(path: 'search' | 'lookup', params: Record<string, string>): Promise<ListedShow[]> {
  const url = `https://itunes.apple.com/${path}?${new URLSearchParams({ entity: 'podcast', ...params })}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(5000), redirect: 'error' });
  if (!response.ok) throw new Error(`Apple's ${path} answered ${response.status}`);
  return v.parse(Answer, await response.json()).results.filter((entry) => entry !== null);
}

/** Apple Podcasts' public directory: no key, and about 20 requests a minute from one address. */
export const appleDirectory: Directory = {
  search: (name) => ask('search', { term: name, media: 'podcast', limit: '25' }),
  lookup: async (appleId, country) =>
    (await ask('lookup', { id: appleId, ...(country && { country }) })).find((show) => show.appleId === appleId)
};
