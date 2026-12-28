import type { Episode } from './rss';

const WEEK = 7 * 86_400_000;

/** How often the show comes out, as "1.5"; undefined unless its episodes have two dates to go by. */
export function episodesPerWeek(
  episodes: Array<Pick<Episode, 'published' | 'undated'>>
): string | undefined {
  const dates = episodes.filter(({ undated }) => !undated).map(({ published }) => published);
  // A feed may list its episodes in any order.
  const weeks = (Math.max(...dates) - Math.min(...dates)) / WEEK;
  return weeks > 0 ? (dates.length / weeks).toFixed(1) : undefined;
}
