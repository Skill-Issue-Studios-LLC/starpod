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

// Text even when it reads as a number: a guid must stay as the feed writes
// it ("007", 22 digits), since listeners' saved positions are kept under it,
// and so must a title ("3.10").
const TEXT_ONLY = new Set(['guid', 'media:title', 'podcast:funding', 'podcast:person', 'title']);

const parser = new XMLParser({
  attributeNamePrefix: '',
  // Numeric references (`&#8217;`) as well as named ones, each once.
  htmlEntities: true,
  ignoreAttributes: false,
  processEntities,
  // null leaves the text as it is; the value itself lets it become a number.
  tagValueProcessor: (tag, value) => (TEXT_ONLY.has(tag) ? null : value),
  textNodeName: '$text'
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- parsed XML has any shape
type Node = any;

const list = (value: Node): Array<Node> =>
  value === undefined ? [] : Array.isArray(value) ? value : [value];

/**
 * An element's text, whether or not it has attributes: '' when it is empty,
 * undefined when it isn't there. The first one's when it is repeated.
 */
const text = (value: Node) => {
  const [node] = list(value);
  return typeof node === 'object' ? (node.$text ?? '') : node;
};

/** An element's text if it has some. */
const textIn = (value: Node): string | undefined => {
  const found = `${text(value) ?? ''}`;
  return found === '' ? undefined : found;
};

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

/**
 * A chapter from what a feed or a chapters file gives for it, whatever that
 * is: none unless it has a time and a title.
 */
export function chapterFrom(start: unknown, title: unknown, url: unknown): Array<Chapter> {
  const seconds =
    typeof start === 'string' && PLAY_TIME.test(start)
      ? start.split(':').reduce((total, part) => total * 60 + Number(part), 0)
      : start;
  const name = typeof title === 'string' ? title.trim() : '';
  return name && typeof seconds === 'number'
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

/** An item's `<podcast:person>` tags that give a name. */
function peopleOf(item: Node): Array<FeedPerson> | undefined {
  const people = list(item['podcast:person']).flatMap((person) => {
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
    title: textIn(channel.title) ?? '',
    description: textIn(channel.description) ?? '',
    link: channel.link?.href ?? channel.link,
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
      // A field's text, which may be the number 0; undefined when it is empty.
      const textField = (name: string): Node => {
        const found = text(item[name]);
        return found === '' ? undefined : found;
      };
      const number = textField('itunes:episode');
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
          text(item.description) ??
          textIn(item.summary),
        published: date ? Date.parse(date) : undefined,
        enclosures: [
          ...list(item.enclosure),
          ...list(item['media:thumbnail']),
          ...list(item['media:content'])
        ].filter((enclosure) => enclosure.url),
        // Show notes are text even when they read as a number.
        content_encoded: textIn(item['content:encoded']),
        podcast_transcript: list(item['podcast:transcript']).filter(({ url }) => url),
        itunes_summary: textField('itunes:summary'),
        itunes_duration: textField('itunes:duration'),
        // Only a number numbers it: not "S01E02".
        itunes_episode: typeof number === 'number' ? number : undefined,
        itunes_episodeType: textIn(item['itunes:episodeType'])?.toLowerCase(),
        itunes_image: list(item['itunes:image']).find(({ href }) => href)
      };
    })
  };
}
