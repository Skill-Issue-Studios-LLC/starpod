import type { Clip, Person, PodcastSeries, WebSite, WithContext } from 'schema-dts';

import type { Host, StarpodConfig } from '../utils/config';
import { episodeLabel } from '../utils/episode-label';
import { truncate } from '../utils/truncate';
import type { Chapter } from './chapters';
import { momentUrl } from './moment';
import type { Episode, Show } from './rss';

/** How long a search result's description may run before it is cut. */
const META_DESCRIPTION_LENGTH = 155;

export function metaDescription(text: string): string {
  return truncate(text, META_DESCRIPTION_LENGTH);
}

/** An episode page's title: its own, the show's, then its number if it has one. */
export function episodeTitle(
  episode: Pick<Episode, 'episodeNumber' | 'title'>,
  showTitle: string
): string {
  return [episode.title, showTitle, episodeLabel(episode.episodeNumber)]
    .filter(Boolean)
    .join(' - ');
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

/**
 * An episode's chapters as the key moments of its video or audio, in whole
 * seconds, without one that starts and ends within the same second.
 */
export function chapterClips(
  chapters: Array<Chapter>,
  duration: number,
  page: URL | string
): Array<Clip> {
  return chapters.flatMap(({ start, title }, i) => {
    const end = chapters[i + 1]?.start ?? (duration || undefined);
    const startOffset = Math.floor(start);
    const endOffset = end === undefined ? undefined : Math.floor(end);
    return endOffset === startOffset
      ? []
      : [{ '@type': 'Clip', name: title, startOffset, endOffset, url: momentUrl(page, { start }) }];
  });
}

/** The one `@id` every page gives the show. */
export function seriesId(site: URL | string | undefined): string {
  return `${new URL('/', site).href}#series`;
}

/** The one `@id` every page gives whoever publishes the show. */
export function publisherId(site: URL | string | undefined): string {
  return `${new URL('/', site).href}#publisher`;
}

/**
 * Someone on the show, with their profiles when the config has them and the
 * address of their own page when they have one.
 */
export function personOf(name: string, host?: Host, page?: string): Person {
  const sameAs = [host?.twitter, host?.github, host?.website].filter(
    (url): url is string => Boolean(url)
  );
  return {
    '@type': 'Person',
    ...(page ? { '@id': `${page}#person`, url: page } : {}),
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
    description: show.description,
    url: siteUrl,
    webFeed: config.rssFeed,
    image: show.image,
    author: config.hosts.map((host) => personOf(host.name, host)),
    publisher: {
      '@type': 'Organization',
      '@id': publisherId(site),
      name: show.title,
      url: siteUrl
    },
    // Only what the feed says the show is. `genre` takes the iTunes
    // categories; nothing here guesses a topic the show never claimed.
    ...(show.language ? { inLanguage: show.language } : {}),
    ...(show.categories?.length ? { genre: show.categories } : {}),
    ...(sameAs.length ? { sameAs } : {})
  };
}

/** The one `@id` every page gives the website itself. */
export function websiteId(site: URL | string | undefined): string {
  return `${new URL('/', site).href}#website`;
}

/**
 * The site as a website whose subject is the show, so the two are one thing
 * to a reader that follows `@id`s.
 */
export function siteJsonLd(
  show: Show,
  site: URL | string | undefined
): WithContext<WebSite> {
  return {
    '@context': 'https://schema.org',
    '@type': 'WebSite',
    '@id': websiteId(site),
    url: new URL('/', site).href,
    name: show.title,
    description: show.description,
    about: { '@id': seriesId(site) },
    publisher: { '@id': publisherId(site) },
    ...(show.language ? { inLanguage: show.language } : {})
  };
}
