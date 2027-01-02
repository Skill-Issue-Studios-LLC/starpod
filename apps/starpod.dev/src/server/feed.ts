// Reads a podcast's RSS feed at the boundary: Starpod's own reader parses the
// XML, so the Studio and the site agree about a show, and a FeedSnapshot and
// FeedEpisodes are the only shapes the rest of the app sees.
import { waitUntil } from '@vercel/functions';
import * as v from 'valibot';

import { parseFeed as parseStarpodFeed } from 'starpod/feed';
import { playable } from 'starpod/src/lib/episode-slugs.ts';

import { type EpisodeId, type Person, personId } from './cast';
import { DEFAULT_ACCENT } from '../lib/looks';
import { fingerprintOf, withoutHash } from './fingerprint';
import { hue, type FeedPerson, type FeedRead, type FeedSnapshot, type ShowSettings, type Theme } from './model';
import { platform } from './platform';
import { fetchPublic, NotPublic, TooLarge } from './public-fetch';
import { upToLastTag } from './tags';

const withoutTags = (html: string, tag: RegExp, instead: string) => {
  const tagged = upToLastTag(html);
  return tagged.replace(tag, instead) + html.slice(tagged.length);
};

const stripHtml = (html: string) =>
  withoutTags(withoutTags(html, /<\/?(p|br|div|li|ul|ol|h\d)\b[^>]*>/gi, ' '), /<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Saved fingerprints spell a numeric id as fast-xml-parser 4 read it: `007`
 * is `7` and `3.10` is `3.1`. Another spelling rebuilds that show's site.
 */
const inFingerprint = (id: string) => (id && Math.abs(Number(id)) < 1e15 ? String(Number(id)) : id);

type Parsed = ReturnType<typeof parseStarpodFeed>;

/** Parses feed XML. Throws when it is not an RSS feed with a channel title. */
export const parseFeed = (xml: string, url: string): Omit<FeedSnapshot, 'appleId'> => showIn(parseStarpodFeed(xml), url);

function showIn(parsed: Parsed, url: string): Omit<FeedSnapshot, 'appleId'> {
  const { format, title, description, image, author, people, items } = parsed;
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
    fingerprint: fingerprintOf(parsed, inFingerprint(latest?.guid ?? latest?.title?.trim() ?? ''))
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
export const parseEpisodes = (xml: string): FeedEpisode[] => episodesIn(parseStarpodFeed(xml));

function episodesIn({ items }: Parsed): FeedEpisode[] {
  return v
    .parse(Episodes, items)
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

/**
 * Why a feed could not be read, in words for the person who pasted it.
 * `found` says it of a feed that used to work, for the email in feed-down.ts.
 * Neither quotes what the feed's host sent.
 */
export class FeedError extends Error {
  constructor(message: string, readonly found?: string) {
    super(message);
  }
}

/** Big enough for a feed with thousands of episodes. */
const FEED_MAX_BYTES = 25 * 1024 * 1024;

/**
 * The most of a feed a signed-out preview reads. Smaller than an owner's,
 * because anybody may ask for one: a show long enough to pass it is read in
 * full once its podcaster signs in.
 */
export const PEEK_MAX_BYTES = 4 * 1024 * 1024;

const inMegabytes = (bytes: number) => Math.round(bytes / (1024 * 1024));

/** The feed's response, or a FeedError the owner can act on. */
const getFeed = (url: string, maxBytes: number, headers?: Record<string, string>) =>
  fetchPublic(url, { timeout: 15_000, maxBytes, headers }).catch((error: unknown) => {
    throw error instanceof NotPublic
      ? new FeedError(
          'That is not a public web address. Paste the feed link from your podcast host.',
          'It no longer leads to a public web address.'
        )
      : error instanceof TooLarge
        ? new FeedError(
            `That feed is larger than ${inMegabytes(maxBytes)} MB, too big to read.`,
            `The feed is now larger than ${inMegabytes(maxBytes)} MB, which is too big for Starpod to read.`
          )
        : error instanceof Error && error.name === 'TimeoutError'
          ? new FeedError('That address took too long to answer. Try again in a minute.', 'It takes too long to answer.')
          : new FeedError('We could not reach that address. Check it for typos.', 'We can’t reach it.');
  });

/** What is at the address, and where its redirects ended, or a FeedError the owner can act on. */
async function getText(url: string, maxBytes = FEED_MAX_BYTES): Promise<{ body: string; at: string }> {
  const response = await getFeed(url, maxBytes);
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
  const response = await getFeed(url, FEED_MAX_BYTES, {
    ...(last?.etag && { 'if-none-match': last.etag }),
    ...(last?.lastModified && { 'if-modified-since': last.lastModified })
  });
  if (last && response.status === 304) return { read: last };
  const { parsed, feed: { fingerprint } } = snapshotOf(await textOf(response), url);
  const etag = response.headers.get('etag');
  const lastModified = response.headers.get('last-modified');
  return {
    read: { url, fingerprint, ...(etag && { etag }), ...(lastModified && { lastModified }) },
    episodes: episodesIn(parsed)
  };
}

/** The response's text, or a FeedError saying what it answered instead. */
async function textOf(response: Response): Promise<string> {
  if (!response.ok) {
    throw response.status === 404 || response.status === 410
      ? new FeedError(
          `Nothing is at that address (${response.status}). Copy the feed link again from your podcast host.`,
          `Nothing is there anymore (error ${response.status}).`
        )
      : new FeedError(
          `That address answered with an error (${response.status}). Try again in a minute.`,
          `It answers with an error (${response.status}).`
        );
  }
  return response.text();
}

/** Fetches and parses a feed, without the Apple lookup. */
export const fetchFeed = async (url: string): Promise<Omit<FeedSnapshot, 'appleId'>> =>
  snapshotOf((await getText(url)).body, url).feed;

/** A feed as Starpod's reader gave it, for a caller that reads the episodes too, and the show in it. */
type Snapshot = { parsed: Parsed; feed: Omit<FeedSnapshot, 'appleId'> };

/**
 * The feed at `url`, or the podcast feed the web page there links to. A
 * FeedError says what is there when neither is a feed.
 */
async function readFeed(url: string, maxBytes: number): Promise<Snapshot> {
  const { body, at } = await getText(url, maxBytes);
  const links = feedLinks(body, at);
  try {
    return snapshotOf(body, url);
  } catch (error) {
    if (!links.length && !isPage(body)) throw error;
  }
  for (const link of links.slice(0, 3)) {
    try {
      const { body: xml } = await getText(link, maxBytes);
      // A blog's posts or comments are a feed too, with at most pictures.
      if (hasMedia(xml)) return snapshotOf(xml, link);
    } catch {
      // Try the next one.
    }
  }
  throw new FeedError('That page doesn’t link to a podcast feed. Type your show’s name, or paste its RSS feed address.');
}

/** Fetches a feed as fetchFeed does, or the podcast feed that the web page at that address links to. */
export async function findFeed(url: string): Promise<Omit<FeedSnapshot, 'appleId'>> {
  return (await readFeed(url, FEED_MAX_BYTES)).feed;
}

/** An episode as a signed-out preview lists it: no audio, no people, just the line in the list. */
export type PeekEpisode = { title: string; published: number; number?: string };

/** A show as the signed-out preview shows it: the feed, and only the episodes on the page. */
export type Peek = {
  url: string;
  title: string;
  description: string;
  artwork?: string;
  author?: string;
  /** Newest first, at most `most` of them. */
  episodes: PeekEpisode[];
  /** How many the feed lists in all, trailers left out. */
  episodeCount: number;
};

/** The most each piece of a preview may come to, so a hostile feed can't fill a page or the cache. */
const PEEK_LENGTHS = { title: 200, description: 600, episodeTitle: 200, url: 2000 };

const clamp = (text: string, most: number) => (text.length > most ? `${text.slice(0, most - 1).trimEnd()}…` : text);

/** An address to put in `src`, if it is one a browser should load. */
const webUrl = (value: string | undefined) =>
  value && value.length <= PEEK_LENGTHS.url && /^https?:\/\//i.test(value) ? value : undefined;

/**
 * A show for the signed-out preview: its feed read under the smaller cap, and
 * only the newest `most` episodes kept. Every text is cut to a length, so what
 * is sent back and cached is bounded whatever the feed holds.
 */
export async function peekFeed(url: string, most: number): Promise<Peek> {
  const { parsed, feed } = await readFeed(url, PEEK_MAX_BYTES);
  const episodes = episodesIn(parsed);
  const artwork = webUrl(feed.artwork);
  return {
    url: feed.url,
    title: clamp(feed.title, PEEK_LENGTHS.title),
    description: clamp(feed.description, PEEK_LENGTHS.description),
    ...(artwork && { artwork }),
    ...(feed.author && { author: clamp(feed.author, PEEK_LENGTHS.title) }),
    episodes: episodes
      .slice(-most)
      .reverse()
      .map(({ title, published, number }) => ({
        title: clamp(title, PEEK_LENGTHS.episodeTitle),
        published,
        ...(number && { number: clamp(number, 12) })
      })),
    episodeCount: episodes.length
  };
}

/** Whether a feed encloses anything to play. A type left out, or one for any file, may be audio. */
const hasMedia = (xml: string) =>
  (upToLastTag(xml).match(/<enclosure\s[^>]*>/gi) ?? []).some((tag) => {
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
function snapshotOf(body: string, url: string): Snapshot {
  try {
    const parsed = parseStarpodFeed(body);
    return { parsed, feed: showIn(parsed, url) };
  } catch {
    throw isPage(body)
      ? new FeedError(
          'That is a web page, not a feed. Look for the RSS feed link in your podcast host’s settings.',
          'A web page is there now, not a podcast feed.'
        )
      : new FeedError(
          'That is not a podcast RSS feed. Look for the RSS feed link in your podcast host’s settings.',
          'What is there now is not a podcast feed.'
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
      const { parsed, feed } = snapshotOf(xml, url);
      return { episodes: episodesIn(parsed), fingerprint: feed.fingerprint };
    });
  read.catch(() => {
    if (episodeLists.get(url)?.read === read) episodeLists.delete(url);
  });
  forgetStale(episodeLists, 5 * 60_000);
  episodeLists.set(url, { at: Date.now(), read });
  return read;
}

/** How long a page waits for episodes it can do without. */
const EPISODES_WAIT_MS = 3000;

/**
 * The feed's episodes for a page that works without them: none when the feed
 * can't be read, or isn't yet after a few seconds. The read goes on, so
 * loading the page again finds them.
 */
export async function episodesForPage(url: string): Promise<FeedEpisode[]> {
  const read = readEpisodes(url).then(
    ({ episodes }) => episodes,
    () => []
  );
  waitUntil(read);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<FeedEpisode[]>((resolve) => {
    timer = setTimeout(resolve, EPISODES_WAIT_MS, []);
  });
  return Promise.race([read, late]).finally(() => clearTimeout(timer));
}

/** How many episodes the feed held when it was read. */
export const episodeCount = (feed: FeedSnapshot) => Number(withoutHash(feed.fingerprint).split(':').pop()) || 0;

const firstSentence = (text: string) => text.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? text;

/** The most hosts a new show starts with: past any real show, and few enough that a feed naming 100,000 can't stall us. */
const MOST_HOSTS = 50;

/** A new show's settings, filled in from its feed, in `theme`'s colors. */
export function draftFromFeed(feed: FeedSnapshot, theme: Theme = { accent: hue(DEFAULT_ACCENT), mode: 'system' }): ShowSettings {
  const people = feed.people.filter((person) => person.role === 'host').slice(0, MOST_HOSTS);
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
    theme,
    analytics: true,
  };
}
