/** What the embed player (`/embed`) reads about its episode. */
export interface EmbedEpisode {
  title: string;
  /** Seconds, from the feed; 0 when it gives none. */
  duration: number;
  audio: string;
  /** A small square of the episode's artwork, or the show's. */
  art: string;
}

export interface EmbedQuery {
  slug: string;
  /** Where to start, when the link names a moment. */
  start?: number;
  /** Where to stop, when it names a clip. */
  end?: number;
}

const SECONDS = /^\d{1,6}(?:\.\d{1,3})?$/;

function seconds(value: string | null): number | undefined {
  return value && SECONDS.test(value) ? Number(value) : undefined;
}

/**
 * The episode and moment in the page's own address, which anyone can write:
 * a time that isn't plain seconds, or an end that isn't after its start, is
 * left out. Undefined without an episode, or with a slash in its name: no slug
 * has one, and some servers decode it into a path to another file.
 */
export function readEmbedQuery(search: string): EmbedQuery | undefined {
  const query = new URLSearchParams(search);
  const slug = query.get('episode')?.trim();
  if (!slug || /[/\\]/.test(slug)) {
    return undefined;
  }
  const start = seconds(query.get('t'));
  const end = seconds(query.get('end'));
  return {
    slug,
    ...(start !== undefined && { start }),
    ...(end !== undefined && end > (start ?? 0) && { start: start ?? 0, end })
  };
}

/**
 * The stretch of a `duration`-second episode the player covers: the clip, or
 * all of it. A start past the end of the episode is no moment in it. A
 * duration of 0 is unknown and bounds nothing.
 */
export function stretchOf(
  { start = 0, end }: Omit<EmbedQuery, 'slug'>,
  duration: number
): { from: number; to: number; at: number; clip: boolean } {
  if (duration && start >= duration) {
    return { from: 0, to: duration, at: 0, clip: false };
  }
  return end === undefined
    ? { from: 0, to: duration, at: start, clip: false }
    : { from: start, to: duration ? Math.min(end, duration) : end, at: start, clip: true };
}

const attribute = (value: string) =>
  value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');

/** The HTML that puts an episode's player on another site, as the README has it. */
export function embedCode(
  site: string,
  { slug, start }: Pick<EmbedQuery, 'slug' | 'start'>,
  title: string
): string {
  const src = new URL('/embed', site);
  src.searchParams.set('episode', slug);
  if (start) {
    src.searchParams.set('t', String(Math.floor(start)));
  }
  // Taller with a time: the words being said go in it.
  return `<iframe src="${attribute(src.href)}" title="${attribute(title)}" width="100%" height="${start ? 280 : 160}" style="border: 0; border-radius: 12px; max-width: 800px" loading="lazy"></iframe>`;
}
