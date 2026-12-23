import type { APIRoute } from 'astro';
import { notesText } from '../../lib/notes-text';
import { peopleBySlug } from '../../lib/people';
import { numberAliases } from '../../lib/number-aliases';
import { getAllEpisodes } from '../../lib/rss';

export const prerender = true;

/** One episode as the show-notes search indexes it. */
export interface SearchRecord {
  url: string;
  /** The episode's slug, its `slug` filter in the index. */
  slug: string;
  title: string;
  content: string;
  /**
   * When the episode was published, in milliseconds since the epoch; absent
   * when the feed gave no readable date.
   */
  published?: number;
  /** The episode's short path without its slash ("42"), when it has one. */
  alias?: string;
}

/**
 * The records the build's Pagefind index is made from: each episode's
 * title, people and full show notes as plain text, and nothing else (no
 * transcript, player or navigation). Only built by `astro build`; the
 * integration indexes this file in astro:build:done and then deletes it.
 */
export const GET: APIRoute = async () => {
  const cast = await peopleBySlug();
  const episodes = await getAllEpisodes();
  const aliases = numberAliases(episodes);
  const records: SearchRecord[] = episodes.map((episode) => ({
    url: `/${episode.episodeSlug}`,
    slug: episode.episodeSlug,
    title: episode.title,
    published: episode.undated ? undefined : episode.published,
    alias:
      aliases.get(episode.episodeNumber ?? '') === episode
        ? episode.episodeNumber
        : undefined,
    // The notes first, so a snippet from their opening lines does not run
    // on from the end of the people's names.
    content: [
      notesText(episode.content),
      episode.title,
      ...(cast.get(episode.episodeSlug)?.map((person) => person.name) ?? [])
    ].join('\n')
  }));

  return new Response(JSON.stringify(records), {
    headers: { 'Content-Type': 'application/json' }
  });
};
