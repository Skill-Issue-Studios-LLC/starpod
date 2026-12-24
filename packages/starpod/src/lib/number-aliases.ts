import { RESERVED } from '../utils/reserved-paths';
import type { Episode } from './rss';

/**
 * The short paths that lead to an episode's page: its number (/42), and
 * /Bonus for a bonus, since bonuses have no number. Where episodes share
 * one, as seasons that each count from 1 do, the last in the feed, usually
 * the oldest, has it: a new episode never moves a link already shared. An
 * episode whose own slug is a number ("100") keeps that path for its page, and
 * so does a page of Starpod's (/404) or the site's own (`sitePaths`, "42").
 */
export function numberAliases<
  T extends Pick<Episode, 'episodeNumber' | 'episodeSlug'>
>(episodes: Array<T>, sitePaths: Iterable<string> = []): Map<string, T> {
  // Ignoring case, as some disks and hosts do: there a page at /Bonus would
  // replace the one at /bonus, and redirect to itself.
  const taken = new Set(
    [
      ...RESERVED,
      ...sitePaths,
      ...episodes.map((episode) => episode.episodeSlug)
    ].map((path) => path.toLowerCase())
  );
  const aliases = new Map<string, T>();
  for (const episode of episodes) {
    const alias = episode.episodeNumber;
    if (alias && !taken.has(alias.toLowerCase())) {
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
