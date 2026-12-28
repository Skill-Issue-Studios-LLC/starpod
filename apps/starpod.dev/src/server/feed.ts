// Reads a podcast's RSS feed at the boundary: the XML is parsed with
// valibot into a FeedSnapshot, and the snapshot is the only shape the rest
// of the app sees.
import { XMLParser } from 'fast-xml-parser';
import * as v from 'valibot';

import { playable } from 'starpod/src/lib/episode-slugs.ts';
import { parseFeed as parseStarpodFeed } from 'starpod/src/lib/feed.ts';

import { type EpisodeId, type Person, personId } from './cast';
import { hue, type FeedPerson, type FeedSnapshot, type ShowSettings } from './model';
import { platform } from './platform';
import { fetchPublic, NotPublic, TooLarge } from './public-fetch';

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  htmlEntities: true,
  isArray: (name) => name === 'item' || name === 'podcast:person'
});

// fast-xml-parser gives a plain string for a bare element, or an object
// with #text when the element also has attributes.
const Text = v.pipe(
  v.union([
    v.string(),
    v.number(),
    v.pipe(
      v.object({ '#text': v.optional(v.union([v.string(), v.number()])) }),
      v.transform((node) => node['#text'] ?? '')
    )
  ]),
  v.transform((text) => String(text).trim())
);

const Person = v.object({
  '#text': v.optional(Text),
  '@role': v.optional(v.string()),
  '@img': v.optional(v.string()),
  '@href': v.optional(v.string())
});

const Item = v.object({
  guid: v.optional(Text),
  title: v.optional(Text),
  'podcast:person': v.optional(v.array(v.union([Person, Text])))
});

// The first cover with an address: a feed may repeat the tag, or leave its
// href out.
const Cover = v.pipe(
  v.unknown(),
  v.transform((node) => [node].flat()),
  v.array(v.fallback(v.object({ '@href': v.optional(v.string()) }), {})),
  v.transform((covers) => covers.find((cover) => cover['@href'])?.['@href'])
);

const Feed = v.object({
  rss: v.object({
    channel: v.object({
      title: Text,
      description: v.optional(Text),
      'itunes:summary': v.optional(Text),
      'itunes:author': v.optional(Text),
      'itunes:image': v.optional(Cover),
      image: v.optional(v.object({ url: v.optional(Text) })),
      'podcast:person': v.optional(v.array(v.union([Person, Text]))),
      item: v.optional(v.array(Item), [])
    })
  })
});

const stripHtml = (html: string) =>
  html
    .replace(/<\/?(p|br|div|li|ul|ol|h\d)\b[^>]*>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/\s+/g, ' ')
    .trim();

function toPeople(people: Array<v.InferOutput<typeof Person> | string> = []): FeedPerson[] {
  return people.map((person) =>
    typeof person === 'string'
      ? { name: person, role: 'host' }
      : {
          name: person['#text'] ?? '',
          // The podcast namespace's default role.
          role: (person['@role'] ?? 'host').toLowerCase(),
          ...(person['@img'] && { img: person['@img'] }),
          ...(person['@href'] && { href: person['@href'] })
        }
  ).filter((person) => person.name);
}

/** Parses feed XML. Throws when it is not an RSS feed with a channel title. */
export function parseFeed(xml: string, url: string): Omit<FeedSnapshot, 'appleId'> {
  const { channel } = v.parse(Feed, parser.parse(xml)).rss;
  const [latest] = channel.item;
  // People listed on the show, else the ones on its newest episode.
  const people = toPeople(channel['podcast:person']);
  const artwork = channel['itunes:image'] ?? channel.image?.url;
  const author = channel['itunes:author'];
  return {
    url,
    title: channel.title,
    description: stripHtml(channel.description || channel['itunes:summary'] || ''),
    ...(artwork && { artwork }),
    ...(author && { author }),
    people: people.length ? people : toPeople(latest?.['podcast:person']),
    fingerprint: `${latest?.guid || latest?.title || ''}:${channel.item.length}`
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
const getFeed = (url: string) =>
  fetchPublic(url, { timeout: 15_000, maxBytes: FEED_MAX_BYTES }).catch((error: unknown) => {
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
  if (!response.ok) {
    throw new FeedError(
      response.status === 404 || response.status === 410
        ? `Nothing is at that address (${response.status}). Copy the feed link again from your podcast host.`
        : `That address answered with an error (${response.status}). Try again in a minute.`
    );
  }
  return { body: await response.text(), at: response.url };
}

/** Fetches and parses a feed, without the Apple lookup: what the cron needs. */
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
  const read = getFeed(url)
    .then((response) => {
      if (!response.ok) throw new FeedError(`The feed answered with an error (${response.status}).`);
      return response.text();
    })
    .then((xml) => {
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
export const episodeCount = (feed: FeedSnapshot) => Number(feed.fingerprint.split(':').pop()) || 0;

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
