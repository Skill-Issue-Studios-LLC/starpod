// Reads a podcast's RSS feed at the boundary: Starpod's own reader parses the
// XML, so the Studio and the site agree about a show, and a FeedSnapshot and
// FeedEpisodes are the only shapes the rest of the app sees.
import * as v from 'valibot';

import { parseFeed as parseStarpodFeed } from 'starpod/feed';
import { playable } from 'starpod/src/lib/episode-slugs.ts';

import { type EpisodeId, type Person, personId } from './cast';
import { episodesIn, fingerprintOf } from './fingerprint';
import { hue, type FeedPerson, type FeedRead, type FeedSnapshot, type ShowSettings } from './model';
import { platform } from './platform';
import { fetchPublic, NotPublic, TooLarge } from './public-fetch';

const stripHtml = (html: string) =>
  html
    .replace(/<\/?(p|br|div|li|ul|ol|h\d)\b[^>]*>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Saved fingerprints spell a numeric id as fast-xml-parser 4 read it: `007`
 * is `7` and `3.10` is `3.1`. Another spelling rebuilds that show's site.
 */
const inFingerprint = (id: string) => (id && Math.abs(Number(id)) < 1e15 ? String(Number(id)) : id);

/** Parses feed XML. Throws when it is not an RSS feed with a channel title. */
export function parseFeed(xml: string, url: string): Omit<FeedSnapshot, 'appleId'> {
  const { format, title, description, image, author, people, items } = parseStarpodFeed(xml);
  if (format !== 'rss' || !title) throw new Error('Not an RSS feed with a channel title.');
  const [latest] = items;
  return {
    url,
    title,
    description: stripHtml(description),
    ...(image && { artwork: image }),
    ...(author && { author }),
    // People listed on the show, else the ones on its newest episode.
    people: people ?? latest?.people ?? [],
    fingerprint: fingerprintOf(xml, inFingerprint(latest?.guid ?? latest?.title?.trim() ?? ''), items.length)
  };
}

/** An episode as the people and sponsors pages list it. */
export type FeedEpisode = {
  id: EpisodeId;
  title: string;
  number?: string;
  /** Milliseconds since the epoch; 0 when the feed gives no date. */
  published: number;
  /** The episode's own `<podcast:person>` tags. */
  people: FeedPerson[];
};

const PlainText = v.pipe(
  v.union([v.string(), v.number()]),
  v.transform((text) => String(text).trim())
);

/** What the episode list reads of the items Starpod's own parser gives. */
const Episodes = v.array(
  v.object({
    guid: v.optional(v.string()),
    title: v.optional(PlainText, ''),
    /** NaN when the feed's date doesn't parse. */
    published: v.optional(v.union([v.number(), v.nan()])),
    enclosures: v.array(v.object({ url: v.string(), type: v.optional(v.string()) })),
    people: v.optional(
      v.array(
        v.object({
          name: v.string(),
          role: v.string(),
          img: v.optional(v.string()),
          href: v.optional(v.string())
        })
      ),
      []
    ),
    itunes_episode: v.optional(PlainText),
    itunes_episodeType: v.optional(PlainText)
  })
);

/**
 * Every episode, oldest first, keyed exactly as Starpod keys them: the
 * <guid> as Starpod reads it, else the audio enclosure's URL. Trailers are
 * left out, as Starpod leaves them off the site.
 */
export function parseEpisodes(xml: string): FeedEpisode[] {
  return v
    .parse(Episodes, parseStarpodFeed(xml).items)
    .flatMap(({ guid, title, published, enclosures, people, itunes_episode, itunes_episodeType }) => {
      if (itunes_episodeType?.toLowerCase() === 'trailer') return [];
      const files = playable(enclosures);
      const audio = files.find((e) => e.type?.toLowerCase().startsWith('audio/')) ?? files[0];
      const id = guid ?? audio?.url;
      if (!id) return [];
      return [
        {
          id,
          title,
          ...(itunes_episode && { number: itunes_episode }),
          published: published || 0,
          people
        }
      ];
    })
    .toSorted((a, b) => a.published - b.published);
}

const sameFeed = (a: string, b: string) =>
  a.replace(/^https?:\/\//, '').replace(/\/$/, '') === b.replace(/^https?:\/\//, '').replace(/\/$/, '');

/**
 * The show's Apple Podcasts id: the search result whose feed is this feed,
 * else the only result named exactly as the show (Apple keeps the feed URL
 * it first saw, and hosts move feeds, e.g. rss. to rss2.).
 */
export async function findAppleId(title: string, url: string): Promise<string | undefined> {
  try {
    const listed = await platform.directory.search(title);
    const named = listed.filter((show) => show.title.toLowerCase() === title.toLowerCase());
    return (
      listed.find((show) => show.feedUrl && sameFeed(show.feedUrl, url)) ??
      (named.length === 1 ? named[0] : undefined)
    )?.appleId;
  } catch {
    // Apple is a nicety; a show without it is still a show.
    return undefined;
  }
}

/** Why a feed could not be read, in words for the person who pasted it. */
export class FeedError extends Error {}

/** Big enough for a feed with thousands of episodes. */
const FEED_MAX_BYTES = 25 * 1024 * 1024;

/** The feed's response, or a FeedError the owner can act on. */
const getFeed = (url: string, headers?: Record<string, string>) =>
  fetchPublic(url, { timeout: 15_000, maxBytes: FEED_MAX_BYTES, headers }).catch((error: unknown) => {
    throw new FeedError(
      error instanceof NotPublic
        ? 'That is not a public web address. Paste the feed link from your podcast host.'
        : error instanceof TooLarge
          ? 'That feed is larger than 25 MB, too big to read.'
          : error instanceof Error && error.name === 'TimeoutError'
            ? 'That address took too long to answer. Try again in a minute.'
            : 'We could not reach that address. Check it for typos.'
    );
  });

/** What is at the address, and where its redirects ended, or a FeedError the owner can act on. */
async function getText(url: string): Promise<{ body: string; at: string }> {
  const response = await getFeed(url);
  return { body: await textOf(response), at: response.url };
}

/**
 * Reads a published feed for the hourly pass, with the episodes to build from
 * if it changed. A host that says it is as it was last time (304) sends no
 * body, and `feed.read` comes back as it is.
 * That is asked only while the site is built from that read, so a host that
 * wrongly says "unchanged" can't keep a rebuild going every hour.
 */
export async function checkFeed(url: string, feed: FeedSnapshot): Promise<{ read: FeedRead; episodes?: FeedEpisode[] }> {
  const last = feed.read?.url === url && feed.read.fingerprint === feed.fingerprint ? feed.read : undefined;
  const response = await getFeed(url, {
    ...(last?.etag && { 'if-none-match': last.etag }),
    ...(last?.lastModified && { 'if-modified-since': last.lastModified })
  });
  if (last && response.status === 304) return { read: last };
  const xml = await textOf(response);
  const { fingerprint } = snapshotOf(xml, url);
  const etag = response.headers.get('etag');
  const lastModified = response.headers.get('last-modified');
  return {
    read: { url, fingerprint, ...(etag && { etag }), ...(lastModified && { lastModified }) },
    episodes: parseEpisodes(xml)
  };
}

/** The response's text, or a FeedError saying what it answered instead. */
async function textOf(response: Response): Promise<string> {
  if (!response.ok) {
    throw new FeedError(
      response.status === 404 || response.status === 410
        ? `Nothing is at that address (${response.status}). Copy the feed link again from your podcast host.`
        : `That address answered with an error (${response.status}). Try again in a minute.`
    );
  }
  return response.text();
}

/** Fetches and parses a feed, without the Apple lookup. */
export const fetchFeed = async (url: string): Promise<Omit<FeedSnapshot, 'appleId'>> =>
  snapshotOf((await getText(url)).body, url);

/** Fetches a feed as fetchFeed does, or the podcast feed that the web page at that address links to. */
export async function findFeed(url: string): Promise<Omit<FeedSnapshot, 'appleId'>> {
  const { body, at } = await getText(url);
  const links = feedLinks(body, at);
  try {
    return snapshotOf(body, url);
  } catch (error) {
    if (!links.length && !isPage(body)) throw error;
  }
  for (const link of links.slice(0, 3)) {
    try {
      const { body: xml } = await getText(link);
      // A blog's posts or comments are a feed too, with at most pictures.
      if (hasMedia(xml)) return snapshotOf(xml, link);
    } catch {
      // Try the next one.
    }
  }
  throw new FeedError('That page doesn’t link to a podcast feed. Type your show’s name, or paste its RSS feed address.');
}

/** Whether a feed encloses anything to play. A type left out, or one for any file, may be audio. */
const hasMedia = (xml: string) =>
  (xml.match(/<enclosure\s[^>]*>/gi) ?? []).some((tag) => {
    const type = /\stype\s*=\s*["']([^"']+)/i.exec(tag)?.[1];
    return !type || /^\s*(audio\/|video\/|application\/octet-stream)/i.test(type);
  });

const isPage = (body: string) => /<html[\s>]/i.test(body.slice(0, 2000));

/** The feeds a page names in its head: `<link rel="alternate" type="application/rss+xml">`. */
export function feedLinks(html: string, pageUrl: string): string[] {
  return (html.slice(0, 500_000).match(/<link\s[^<>]*>/gi) ?? []).flatMap((tag) => {
    const attributes = new Map(
      [...tag.matchAll(/\s([a-z]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)].map(
        ([, name, double, single, bare]) => [name.toLowerCase(), double ?? single ?? bare]
      )
    );
    const href = attributes.get('href')?.replaceAll('&amp;', '&');
    return /\balternate\b/i.test(attributes.get('rel') ?? '') &&
      attributes.get('type')?.toLowerCase() === 'application/rss+xml' &&
      href &&
      URL.canParse(href, pageUrl)
      ? [new URL(href, pageUrl).href]
      : [];
  });
}

/** The feed in `body`, or a FeedError saying what is there instead. */
function snapshotOf(body: string, url: string): Omit<FeedSnapshot, 'appleId'> {
  try {
    return parseFeed(body, url);
  } catch {
    throw new FeedError(
      isPage(body)
        ? 'That is a web page, not a feed. Look for the RSS feed link in your podcast host’s settings.'
        : 'That is not a podcast RSS feed. Look for the RSS feed link in your podcast host’s settings.'
    );
  }
}

const episodeLists = new Map<string, { at: number; read: Promise<EpisodeRead> }>();

/** Drops entries older than `maxAgeMs`, so a warm instance keeps only recent reads. */
export function forgetStale(cache: Map<string, { at: number }>, maxAgeMs: number) {
  const now = Date.now();
  for (const [key, { at }] of cache) if (now - at >= maxAgeMs) cache.delete(key);
}

/** A feed's episodes, and the fingerprint of the same read. */
export type EpisodeRead = { episodes: FeedEpisode[]; fingerprint: string };

/** The feed's episodes, from a read at most `maxAgeMs` old: five minutes, unless told. */
export function readEpisodes(url: string, maxAgeMs = 5 * 60_000): Promise<EpisodeRead> {
  const cached = episodeLists.get(url);
  if (cached && Date.now() - cached.at < maxAgeMs) return cached.read;
  const read = getText(url)
    .then(({ body: xml }) => {
      // First: it says in words what is wrong with a page that is no feed.
      const { fingerprint } = snapshotOf(xml, url);
      return { episodes: parseEpisodes(xml), fingerprint };
    });
  read.catch(() => {
    if (episodeLists.get(url)?.read === read) episodeLists.delete(url);
  });
  forgetStale(episodeLists, 5 * 60_000);
  episodeLists.set(url, { at: Date.now(), read });
  return read;
}

export const fetchEpisodes = (url: string): Promise<FeedEpisode[]> =>
  readEpisodes(url).then((read) => read.episodes);

/** How many episodes the feed held when it was read. */
export const episodeCount = (feed: FeedSnapshot) => Number(episodesIn(feed.fingerprint).split(':').pop()) || 0;

const firstSentence = (text: string) => text.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? text;

/** A new show's settings, filled in from its feed. */
export function draftFromFeed(feed: FeedSnapshot): ShowSettings {
  const people = feed.people.filter((person) => person.role === 'host');
  const hosts = people.length ? people : [{ name: feed.author || feed.title, href: undefined, img: undefined }];
  const description = feed.description || feed.title;
  return {
    blurb: firstSentence(description),
    description,
    // The feed's hosts host every episode until told otherwise.
    people: hosts.reduce<Person[]>(
      (people, { name, href, img }) => [
        ...people,
        {
          id: personId(name, new Set(people.map((p) => p.id))),
          name,
          bio: '',
          photo: img ?? null,
          ...(href && { website: href }),
          hosting: {},
          exceptions: {}
        }
      ],
      []
    ),
    sponsors: [],
    platforms: feed.appleId
      ? {
          apple: `https://podcasts.apple.com/podcast/id${feed.appleId}`,
          appleIdNumber: feed.appleId,
          overcast: `https://overcast.fm/itunes${feed.appleId}`
        }
      : {},
    rssFeed: feed.url,
    theme: { accent: hue(292), mode: 'system' },
    analytics: true,
  };
}
