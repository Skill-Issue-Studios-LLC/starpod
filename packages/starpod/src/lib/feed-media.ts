/**
 * Video and people discovery for feed items.
 *
 * The parsed feed (src/lib/feed.ts) keeps only the fields src/lib/rss.ts
 * reads, so nested Podcasting 2.0 elements such as
 * `<podcast:alternateEnclosure>` are scanned from the raw feed XML here.
 * An item's video is its first alternate enclosure whose type is video or an
 * HLS playlist; the `<podcast:source uri>` inside it is the stream URL. Its
 * people are its `<podcast:person>` tags: a name, and a role, photo and link
 * when given. Its chapters are the file `<podcast:chapters>` links to, or
 * Podlove Simple Chapters written in the item itself.
 */

import type { Chapter } from './chapters';
import { decodeEntities } from './entities';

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

const HLS_TYPES = ['application/x-mpegurl', 'application/vnd.apple.mpegurl'];

// Attribute names are fixed by this module, never taken from the feed.
const ATTRIBUTE_PATTERNS = {
  href: /\bhref\s*=\s*(["'])(.*?)\1/i,
  img: /\bimg\s*=\s*(["'])(.*?)\1/i,
  role: /\brole\s*=\s*(["'])(.*?)\1/i,
  start: /\bstart\s*=\s*(["'])(.*?)\1/i,
  title: /\btitle\s*=\s*(["'])(.*?)\1/i,
  type: /\btype\s*=\s*(["'])(.*?)\1/i,
  uri: /\buri\s*=\s*(["'])(.*?)\1/i,
  url: /\burl\s*=\s*(["'])(.*?)\1/i
} as const;

function attribute(
  tag: string,
  name: keyof typeof ATTRIBUTE_PATTERNS
): string | undefined {
  const match = tag.match(ATTRIBUTE_PATTERNS[name]);
  return match ? decodeEntities(match[2]) : undefined;
}

/** An element's character data: CDATA sections as-is, the rest decoded. */
function characterData(raw: string): string {
  return raw
    .split(/(<!\[CDATA\[[\s\S]*?\]\]>)/)
    .map((part) =>
      part.startsWith('<![CDATA[') ? part.slice(9, -3) : decodeEntities(part)
    )
    .join('')
    .trim();
}

/** A link worth showing: one to the web. */
export const webUrl = (url: unknown) =>
  typeof url === 'string' && /^https?:\/\//i.test(url) ? url : undefined;

export function isVideoType(type: string): boolean {
  const lower = type.toLowerCase();
  return lower.startsWith('video/') || HLS_TYPES.includes(lower);
}

/** Each item's body, with its guid when it has one. */
function* itemsOf(
  xml: string
): Generator<[guid: string | undefined, body: string]> {
  for (const item of xml.split(/<item[\s>]/i).slice(1)) {
    const body = item.split(/<\/item>/i)[0];
    const guid = body.match(/<guid[^>]*>([\s\S]*?)<\/guid>/i)?.[1];
    yield [guid ? characterData(guid) || undefined : undefined, body];
  }
}

/**
 * Each item's guid, in feed order, as the text it is in the feed (the parser
 * would make a numeric one a number).
 */
export function extractGuids(xml: string): Array<string | undefined> {
  return Array.from(itemsOf(xml), ([guid]) => guid);
}

/**
 * Map each item's guid to its video, for items that carry one.
 */
export function extractVideosByGuid(xml: string): Map<string, FeedVideo> {
  const videos = new Map<string, FeedVideo>();

  for (const [guid, body] of itemsOf(xml)) {
    if (!guid) {
      continue;
    }
    const enclosures = body.match(
      /<podcast:alternateEnclosure\b[\s\S]*?<\/podcast:alternateEnclosure>/gi
    );
    for (const enclosure of enclosures ?? []) {
      const openTag = enclosure.match(
        /<podcast:alternateEnclosure\b[^>]*>/i
      )![0];
      const type = attribute(openTag, 'type') ?? '';
      if (!isVideoType(type)) {
        continue;
      }
      const sourceTag = enclosure.match(/<podcast:source\b[^>]*>/i)?.[0];
      const src = sourceTag && attribute(sourceTag, 'uri');
      if (src) {
        videos.set(guid, { src, type });
        break;
      }
    }
  }

  return videos;
}

/**
 * Map each item's guid to its people, for items that name any. (The
 * channel's own people are the show's current ones, not every episode's.)
 */
export function extractPeopleByGuid(
  xml: string
): Map<string, Array<FeedPerson>> {
  const people = new Map<string, Array<FeedPerson>>();

  for (const [guid, body] of itemsOf(xml)) {
    if (!guid) {
      continue;
    }
    const found: Array<FeedPerson> = [];
    for (const [, tag, text] of body.matchAll(
      /(<podcast:person\b[^>]*>)([\s\S]*?)<\/podcast:person>/gi
    )) {
      const name = characterData(text);
      if (!name) {
        continue;
      }
      found.push({
        name,
        role: (attribute(tag, 'role') ?? 'host').toLowerCase(),
        img: attribute(tag, 'img') || undefined,
        href: attribute(tag, 'href') || undefined
      });
    }
    if (found.length) {
      people.set(guid, found);
    }
  }

  return people;
}

/**
 * Map each item's guid to its chapters, for items that give any. A Podlove
 * start is Normal Play Time: seconds, `MM:SS` or `HH:MM:SS`, with a fraction
 * or not.
 */
export function extractChaptersByGuid(xml: string): Map<string, FeedChapters> {
  const chapters = new Map<string, FeedChapters>();

  for (const [guid, body] of itemsOf(xml)) {
    if (!guid) {
      continue;
    }
    const link = body.match(/<podcast:chapters\b[^>]*>/i)?.[0];
    const url = link && attribute(link, 'url');
    const inline: Array<Chapter> = [];
    for (const [tag] of body.matchAll(/<psc:chapter\b[^>]*>/gi)) {
      const at = attribute(tag, 'start') ?? '';
      const title = attribute(tag, 'title')?.trim();
      if (title && /^(?:\d+:){0,2}\d+(?:\.\d+)?$/.test(at)) {
        inline.push({
          start: at
            .split(':')
            .reduce((total, part) => total * 60 + Number(part), 0),
          title,
          url: webUrl(attribute(tag, 'href'))
        });
      }
    }
    if (url || inline.length) {
      chapters.set(guid, {
        url,
        inline: inline.length ? inline : undefined
      });
    }
  }

  return chapters;
}
