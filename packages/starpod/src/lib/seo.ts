import type { Clip, Person, PodcastSeries, WithContext } from 'schema-dts';

import type { Host, StarpodConfig } from '../utils/config';
import { truncate } from '../utils/truncate';
import type { Chapter } from './chapters';
import type { Show } from './rss';

/** How long a search result's description may run before it is cut. */
const META_DESCRIPTION_LENGTH = 155;

export function metaDescription(text: string): string {
  return truncate(text, META_DESCRIPTION_LENGTH);
}

/** "Episode 42", or "Bonus episode" for a bonus. */
export function episodeLabel(episodeNumber: string | undefined): string {
  return episodeNumber === 'Bonus'
    ? 'Bonus episode'
    : `Episode ${episodeNumber}`;
}

/** The page's title with the show's name after it, unless it names the show. */
export function pageTitle(title: string, showTitle: string): string {
  return title.includes(showTitle) ? title : `${title} - ${showTitle}`;
}

/** An ISO 8601 duration of whole seconds, or undefined for none. */
export function isoDuration(seconds: number): string | undefined {
  const whole = Math.round(seconds);
  if (!whole) {
    return undefined;
  }
  return `PT${Math.floor(whole / 60)}M${whole % 60}S`;
}

/** Where on an episode's page a moment is: `/episode?t=90`. */
export const momentUrl = (page: URL | string, seconds: number) =>
  `${page}?t=${Math.floor(seconds)}`;

/** An episode's chapters as the key moments of its video or audio. */
export function chapterClips(
  chapters: Array<Chapter>,
  duration: number,
  page: URL | string
): Array<Clip> {
  return chapters.map(({ start, title }, i) => ({
    '@type': 'Clip',
    name: title,
    startOffset: Math.floor(start),
    endOffset: Math.floor(chapters[i + 1]?.start ?? duration) || undefined,
    url: momentUrl(page, start)
  }));
}

/** The one `@id` every page gives the show. */
export function seriesId(site: URL | string | undefined): string {
  return `${new URL('/', site).href}#series`;
}

/** Someone on the show, with their profiles when the config has them. */
export function personOf(name: string, host?: Host): Person {
  const sameAs = [host?.twitter, host?.github, host?.website].filter(
    (url): url is string => Boolean(url)
  );
  return {
    '@type': 'Person',
    name,
    ...(sameAs.length ? { sameAs } : {})
  };
}

/**
 * A sitemap URL's page as the site's own routes name it: without Astro's
 * `base` or a trailing slash ("/podcast/episode/" → "/episode").
 */
export function sitemapPage(url: string, base: string) {
  const path = decodeURI(new URL(url).pathname);
  const root = base.replace(/\/$/, '');
  const page =
    root && (path === root || path.startsWith(`${root}/`))
      ? path.slice(root.length)
      : path;
  return page.replace(/(.)\/$/, '$1') || '/';
}

export function seriesJsonLd(
  show: Show,
  config: StarpodConfig,
  site: URL | string | undefined
): WithContext<PodcastSeries> {
  const siteUrl = new URL('/', site).href;
  const { apple, overcast, pocketCasts, spotify, youtube } = config.platforms;
  const sameAs = [apple, spotify, youtube, overcast, pocketCasts].filter(
    (url): url is string => Boolean(url)
  );
  return {
    '@context': 'https://schema.org',
    '@type': 'PodcastSeries',
    '@id': seriesId(site),
    name: show.title,
    about: config.blurb,
    description: show.description,
    url: siteUrl,
    webFeed: config.rssFeed,
    image: show.image,
    author: config.hosts.map((host) => personOf(host.name, host)),
    publisher: {
      '@type': 'Organization',
      name: show.title,
      url: siteUrl
    },
    ...(sameAs.length ? { sameAs } : {})
  };
}
