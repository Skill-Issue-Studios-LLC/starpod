/**
 * A podcast feed's XML as plain objects: the show, and each item with the
 * fields Starpod reads, named as `rss-to-json` named them (`itunes:episode`
 * is `itunes_episode`), and its guid, video, people and chapters. The other
 * fields are not validated here; src/lib/rss.ts does that.
 */
import { XMLParser, type ProcessEntitiesOptions } from 'fast-xml-parser';

import type { Chapter } from './chapters';

// Expansion limits count only the entities a feed declares in its own
// DOCTYPE, which is where an entity bomb comes from. fast-xml-parser counts
// every reference by default, and real feeds exceed that: their show notes
// are HTML written as thousands of `&lt;` and `&amp;`.
const processEntities: ProcessEntitiesOptions & { appliesTo: 'external' } = {
  appliesTo: 'external'
};

const parser = new XMLParser({
  attributeNamePrefix: '',
  // Numeric references (`&#8217;`) as well as named ones, each once.
  htmlEntities: true,
  ignoreAttributes: false,
  // Text stays as the feed writes it, even when it reads as a number or as
  // `true`: a title ("3.10"), or a guid ("007", 22 digits), since listeners'
  // saved positions are kept under it.
  parseTagValue: false,
  processEntities,
  textNodeName: '$text'
});

type Node = any;

const list = (value: Node): Array<Node> =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];

/**
 * An element's text, whether or not it has attributes: '' when it is empty,
 * undefined when it isn't there. The first with some when it is repeated.
 */
const text = (value: Node) => {
  const texts = list(value).map((node) =>
    typeof node === 'object' ? (node.$text ?? '') : node
  );
  return texts.find(Boolean) ?? texts[0];
};

/** An element's text if it has some. */
const textIn = (value: Node): string | undefined => text(value) || undefined;

export interface FeedVideo {
  src: string;
  type: string;
}

export interface FeedPerson {
  name: string;
  /** The tag's role, lower case; the namespace's default is host. */
  role: string;
  img?: string;
  href?: string;
}

export interface FeedChapters {
  /** The `<podcast:chapters>` JSON file. */
  url?: string;
  /** Podlove Simple Chapters (`<psc:chapter>`). */
  inline?: Array<Chapter>;
}

/** A link worth showing: one to the web. */
export const webUrl = (url: unknown) =>
  typeof url === 'string' && /^\s*https?:\/\//i.test(url) ? url.trim() : undefined;

/** Normal Play Time: seconds, `MM:SS` or `HH:MM:SS`, with a fraction or not. */
const PLAY_TIME = /^\s*(?:\d+:){0,2}\d+(?:\.\d+)?\s*$/;

/** Seconds from a number, or from a Normal Play Time written as text. */
export function playTime(time: unknown): number | undefined {
  if (typeof time === 'string' && PLAY_TIME.test(time)) {
    return time.split(':').reduce((total, part) => total * 60 + Number(part), 0);
  }
  return typeof time === 'number' ? time : undefined;
}

/**
 * A chapter from what a feed or a chapters file gives for it, whatever that
 * is: none unless it has a time and a title.
 */
export function chapterFrom(start: unknown, title: unknown, url: unknown): Array<Chapter> {
  const seconds = playTime(start);
  const name = typeof title === 'string' ? title.trim() : '';
  return name && seconds !== undefined
    ? [{ start: seconds, title: name, url: webUrl(url) }]
    : [];
}

const HLS_TYPES = ['application/x-mpegurl', 'application/vnd.apple.mpegurl'];

function isVideoType(type: string): boolean {
  const lower = type.toLowerCase();
  return lower.startsWith('video/') || HLS_TYPES.includes(lower);
}

/** The stream of the first alternate enclosure that is video or HLS. */
function videoOf(item: Node): FeedVideo | undefined {
  return list(item['podcast:alternateEnclosure'])
    .map((enclosure) => ({
      src: list(enclosure['podcast:source'])[0]?.uri,
      type: enclosure.type ?? ''
    }))
    .find(({ src, type }) => src && isVideoType(type));
}

/** The `<podcast:person>` tags of the show or an item that give a name. */
function peopleOf(node: Node): Array<FeedPerson> | undefined {
  const people = list(node['podcast:person']).flatMap((person) => {
    const name = textIn(person)?.trim();
    return name
      ? [
          {
            name,
            role: (person.role ?? 'host').toLowerCase(),
            img: person.img || undefined,
            href: person.href || undefined
          }
        ]
      : [];
  });
  return people.length ? people : undefined;
}

/**
 * A channel's iTunes categories, each a subcategory under the parent it is
 * written inside ("Society & Culture > Personal Journals").
 */
function categoriesOf(channel: Node): Array<string> {
  return list(channel['itunes:category']).flatMap((category) => {
    const name = category?.text;
    if (typeof name !== 'string' || !name.trim()) {
      return [];
    }
    const under = list(category['itunes:category'])
      .map((child) => child?.text)
      .filter((child): child is string => typeof child === 'string' && Boolean(child.trim()))
      .map((child) => `${name} > ${child}`);
    return [name, ...under];
  });
}

/** Where an item gives its chapters, if it does. */
function chaptersOf(item: Node): FeedChapters | undefined {
  const url = list(item['podcast:chapters']).map((file) => webUrl(file.url)).find(Boolean);
  const inline = list(item['psc:chapters'])
    .flatMap((chapters) => list(chapters['psc:chapter']))
    .flatMap(({ href, start, title }) => chapterFrom(start, title, href));
  return url || inline.length
    ? { url, inline: inline.length ? inline : undefined }
    : undefined;
}

export function parseFeed(xml: string) {
  const parsed = parser.parse(xml);
  const root = parsed.rss?.channel ?? parsed.feed;
  // An error page served with a 200 is not a feed with no episodes.
  if (root === undefined) {
    throw new Error('[starpod] The feed has no RSS <channel> or Atom <feed>.');
  }
  const channel = list(root)[0] ?? {};

  return {
    format: parsed.rss?.channel === undefined ? 'atom' : 'rss',
    title: textIn(channel.title) ?? '',
    description: textIn(channel.description) ?? textIn(channel['itunes:summary']) ?? '',
    author: textIn(channel['itunes:author']),
    language: textIn(channel.language) || undefined,
    categories: categoriesOf(channel),
    people: peopleOf(channel),
    // RSS gives the address as the tag's text, Atom as its href.
    link:
      list(channel.link)
        .map((link) => webUrl(link.href ?? textIn(link)))
        .find(Boolean) ?? '',
    image:
      [
        ...list(channel.image).map(({ url }) => textIn(url)),
        ...list(channel['itunes:image']).map(({ href }) => href)
      ].find(Boolean) ?? '',
    funding: list(channel['podcast:funding']).map((tag) => ({
      label: textIn(tag),
      url: tag?.url
    })),
    items: list(channel.item ?? channel.entry).map((item: Node) => {
      const date = textIn(item.pubDate) ?? textIn(item.created);
      const group = item['media:group'];
      const field = textIn(item['itunes:episode'])?.trim() ?? '';
      const number = /^\d+$/.test(field) ? Number(field) : NaN;
      return {
        guid: textIn(item.guid)?.trim() || undefined,
        video: videoOf(item),
        people: peopleOf(item),
        chapters: chaptersOf(item),
        // A Media RSS group's title and description come first, as they
        // did in rss-to-json; then a summary with attributes, the
        // description, and last a plain summary.
        title: textIn(group?.['media:title']) ?? text(item.title),
        description:
          textIn(group?.['media:description']) ??
          textIn(item.summary?.$text) ??
          textIn(item.description) ??
          textIn(item.summary),
        published: date ? Date.parse(date) : undefined,
        enclosures: [
          ...list(item.enclosure),
          ...list(item['media:thumbnail']),
          ...list(item['media:content'])
        ].filter((enclosure) => enclosure.url),
        content_encoded: textIn(item['content:encoded']),
        podcast_transcript: list(item['podcast:transcript']).filter(({ url }) => url),
        itunes_summary: textIn(item['itunes:summary']),
        itunes_duration: textIn(item['itunes:duration']),
        // Only a whole number numbers it: not "S01E02", "1.5" or "1e3".
        itunes_episode: Number.isSafeInteger(number) ? number : undefined,
        itunes_episodeType: textIn(item['itunes:episodeType'])?.toLowerCase(),
        itunes_image: list(item['itunes:image']).find(({ href }) => href),
        itunes_keywords: textIn(item['itunes:keywords'])
      };
    })
  };
}
