import { readMoment, type Moment } from './moment';

/** What the embed player (`/embed`) reads about its episode. */
export interface EmbedEpisode {
  title: string;
  /** Seconds, from the feed; 0 when it gives none. */
  duration: number;
  audio: string;
  /** A small square of the episode's artwork, or the show's. */
  art: string;
}

/** An episode, and where to start and stop when the link names a moment. */
export type EmbedQuery = { slug: string } & Partial<Moment>;

/**
 * The episode and moment in the page's own address, which anyone can write.
 * Undefined without an episode, or with a slash in its name: no slug has one,
 * and some servers decode it into a path to another file.
 */
export function readEmbedQuery(search: string): EmbedQuery | undefined {
  const slug = new URLSearchParams(search).get('episode')?.trim();
  if (!slug || /[/\\]/.test(slug)) {
    return undefined;
  }
  return { slug, ...readMoment(search) };
}

/**
 * The stretch the player covers until the file's own length is known: the
 * clip, or all of an episode of `duration` seconds by its feed (0 when it
 * gives none). The feed can be wrong, as when ads are put in at download, so
 * it cuts no moment short, and one that starts past it leaves the end unknown.
 */
export function stretchOf(
  { start = 0, end }: Omit<EmbedQuery, 'slug'>,
  duration: number
): { from: number; to: number; at: number; clip: boolean } {
  return end === undefined
    ? { from: 0, to: start < duration ? duration : 0, at: start, clip: false }
    : { from: start, to: end, at: start, clip: true };
}

/** A path of this site's, under Astro's `base`. */
export const sitePath = (path = ''): string =>
  `${import.meta.env.BASE_URL.replace(/\/$/, '')}/${path}`;

const attribute = (value: string) =>
  value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');

/** The HTML that puts an episode's player on another site, as the README has it. */
export function embedCode(
  site: string,
  { slug, start }: Pick<EmbedQuery, 'slug' | 'start'>,
  title: string
): string {
  const src = new URL(sitePath('embed'), site);
  src.searchParams.set('episode', slug);
  if (start) {
    src.searchParams.set('t', String(Math.floor(start)));
  }
  // Taller with a time: the words being said go in it.
  return `<iframe src="${attribute(src.href)}" title="${attribute(title)}" width="100%" height="${start ? 280 : 160}" style="border: 0; border-radius: 12px; max-width: 800px" loading="lazy"></iframe>`;
}
