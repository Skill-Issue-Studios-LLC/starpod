// Reads a podcast's RSS feed at the boundary: the XML is parsed with
// valibot into a FeedSnapshot, and the snapshot is the only shape the rest
// of the app sees.
import { XMLParser } from 'fast-xml-parser';
import * as v from 'valibot';

import { hue, type FeedPerson, type FeedSnapshot, type ShowSettings } from './model';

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

const Feed = v.object({
  rss: v.object({
    channel: v.object({
      title: Text,
      description: v.optional(Text),
      'itunes:summary': v.optional(Text),
      'itunes:author': v.optional(Text),
      'itunes:image': v.optional(v.object({ '@href': v.string() })),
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
  const artwork = channel['itunes:image']?.['@href'] ?? channel.image?.url;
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

const AppleSearch = v.object({
  results: v.array(
    v.object({
      collectionId: v.number(),
      collectionName: v.optional(v.string()),
      feedUrl: v.optional(v.string())
    })
  )
});

const sameFeed = (a: string, b: string) =>
  a.replace(/^https?:\/\//, '').replace(/\/$/, '') === b.replace(/^https?:\/\//, '').replace(/\/$/, '');

/**
 * The show's Apple Podcasts id: the search result whose feed is this feed,
 * else the only result named exactly as the show (Apple keeps the feed URL
 * it first saw, and hosts move feeds, e.g. rss. to rss2.).
 */
async function findAppleId(title: string, url: string): Promise<string | undefined> {
  try {
    const search = new URL('https://itunes.apple.com/search');
    search.search = new URLSearchParams({ term: title, media: 'podcast', entity: 'podcast', limit: '25' }).toString();
    const response = await fetch(search, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) return undefined;
    const { results } = v.parse(AppleSearch, await response.json());
    const named = results.filter(
      (result) => result.collectionName?.toLowerCase() === title.toLowerCase()
    );
    const match =
      results.find((result) => result.feedUrl && sameFeed(result.feedUrl, url)) ??
      (named.length === 1 ? named[0] : undefined);
    return match && String(match.collectionId);
  } catch {
    // Apple is a nicety; a show without it is still a show.
    return undefined;
  }
}

/** Why a feed could not be read, in words for the person who pasted it. */
export class FeedError extends Error {}

/** Fetches and parses a feed, without the Apple lookup: what the cron needs. */
export async function fetchFeed(url: string): Promise<Omit<FeedSnapshot, 'appleId'>> {
  let response: Response;
  try {
    response = await fetch(url, { signal: AbortSignal.timeout(15_000) });
  } catch (error) {
    throw new FeedError(
      error instanceof Error && error.name === 'TimeoutError'
        ? 'That address took too long to answer. Try again in a minute.'
        : 'We could not reach that address. Check it for typos.'
    );
  }
  if (!response.ok) {
    throw new FeedError(
      response.status === 404 || response.status === 410
        ? `Nothing is at that address (${response.status}). Copy the feed link again from your podcast host.`
        : `That address answered with an error (${response.status}). Try again in a minute.`
    );
  }
  const body = await response.text();
  try {
    return parseFeed(body, url);
  } catch {
    throw new FeedError(
      /<html[\s>]/i.test(body.slice(0, 2000))
        ? 'That is a web page, not a feed. Look for the RSS feed link in your podcast host’s settings.'
        : 'That is not a podcast RSS feed. Look for the RSS feed link in your podcast host’s settings.'
    );
  }
}

export async function readFeed(url: string): Promise<FeedSnapshot> {
  const snapshot = await fetchFeed(url);
  const appleId = await findAppleId(snapshot.title, url);
  return appleId ? { ...snapshot, appleId } : snapshot;
}

/** How many episodes the feed held when it was read. */
export const episodeCount = (feed: FeedSnapshot) => Number(feed.fingerprint.split(':').pop()) || 0;

const fileName = (name: string) =>
  `${name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'host'}.jpg`;

const firstSentence = (text: string) => text.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? text;

/** A new show's settings, filled in from its feed. */
export function draftFromFeed(feed: FeedSnapshot): ShowSettings {
  const people = feed.people.filter((person) => person.role === 'host');
  const hosts = people.length ? people : [{ name: feed.author || feed.title, href: undefined, img: undefined }];
  const description = feed.description || feed.title;
  return {
    blurb: firstSentence(description),
    description,
    hosts: hosts.map(({ name, href, img }) => ({
      name,
      bio: '',
      img: img ?? fileName(name),
      ...(href && { website: href })
    })),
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
    indexable: true
  };
}
