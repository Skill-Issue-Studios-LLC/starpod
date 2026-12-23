import type { Episode } from './rss';

/**
 * The short paths that lead to an episode's page: its number (/42), and
 * /Bonus for a bonus, since bonuses have no number. Where episodes share
 * one, as seasons that each count from 1 do, the last in the feed, usually
 * the oldest, has it: a new episode never moves a link already shared. An
 * episode whose own slug is a number ("100") keeps that path for its page.
 */
export function numberAliases<
  T extends Pick<Episode, 'episodeNumber' | 'episodeSlug'>
>(episodes: Array<T>): Map<string, T> {
  const slugs = new Set(episodes.map((episode) => episode.episodeSlug));
  const aliases = new Map<string, T>();
  for (const episode of episodes) {
    const alias = episode.episodeNumber;
    if (
      alias &&
      // What rss.ts gives an episode the feed doesn't number.
      alias !== 'undefined' &&
      !slugs.has(alias.toLowerCase())
    ) {
      aliases.set(alias, episode);
    }
  }
  return aliases;
}

/** The page a short path leads to: the episode's slug, under Astro's `base`. */
export const aliasedPage = (
  episode: Pick<Episode, 'episodeSlug'>,
  site: URL
): URL =>
  new URL(
    `${import.meta.env.BASE_URL.replace(/\/$/, '')}/${episode.episodeSlug}`,
    site
  );
