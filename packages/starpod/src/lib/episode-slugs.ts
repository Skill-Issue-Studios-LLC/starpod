/**
 * Which of a feed's items are episodes, and the address of each one's page.
 * The site and the ATProto publisher both ask here, so that a published
 * document links to the page the site built.
 */
import { dasherize } from '../utils/dasherize';
import { RESERVED } from '../utils/reserved-paths';

interface Enclosure {
  url: string;
  type?: string;
}

/** The parts of a feed item that decide this, as parseFeed() gives them. */
export interface FeedItem {
  /** Decoded, as the page shows it. */
  title: string;
  /** NaN when the date doesn't parse. */
  published?: number;
  itunes_episode?: number;
  itunes_episodeType?: string;
  enclosures: Array<Enclosure>;
}

const IMAGE = /^[^?#]*\.(?:avif|bmp|gif|heic|ico|jpe?g|png|svg|tiff?|webp)(?:[?#]|$)/i;

/** An item's files to play. An enclosure can be a cover too, often with no type. */
export const playable = (enclosures: Array<Enclosure>): Array<Enclosure> =>
  enclosures.filter(({ type, url }) =>
    type ? !/^image\//i.test(type) : !IMAGE.test(url)
  );

/** Digits, or "Bonus"; undefined when the feed doesn't number the item. */
export const episodeNumber = (
  item: Pick<FeedItem, 'itunes_episode' | 'itunes_episodeType'>
): string | undefined =>
  item.itunes_episodeType === 'bonus' ? 'Bonus' : item.itunes_episode?.toString();

/**
 * The items by date, each with its index. One without a date has its
 * neighbor's: feeds list the newest first, or a few the oldest. Where dates
 * tie, the lower number is older, whatever is added to the feed later.
 */
function oldestFirst(items: Array<FeedItem>): Array<[index: number, item: FeedItem]> {
  const dates = items.flatMap(({ published }) => published || []);
  const ordered = [...items.entries()];
  if (!(dates[0]! < dates.at(-1)!)) {
    ordered.reverse();
  }
  let date = 0;
  return ordered
    .map(([index, item]) => ({
      index,
      item,
      date: (date = item.published || date),
      number: item.published ? (item.itunes_episode ?? 0) : Number.MAX_SAFE_INTEGER
    }))
    .sort((a, b) => a.date - b.date || a.number - b.number)
    .map(({ index, item }) => [index, item]);
}

/**
 * Each item's slug, in the items' order; undefined for a trailer, or an item
 * with nothing to play, which get no page.
 *
 * Where a title repeats, the oldest episode has the plain slug and the others
 * add their number. So does a title that is a page of Starpod's own, such as
 * "Contact". A slug depends on older episodes alone, so a new one never moves
 * a link already shared.
 */
export function episodeSlugs(items: Array<FeedItem>): Array<string | undefined> {
  const slugs = new Array<string | undefined>(items.length).fill(undefined);
  const taken = new Set(RESERVED);
  /** The next number to try for each repeated title, so that a feed of one title takes linear time. */
  const counts = new Map<string, number>();
  for (const [index, item] of oldestFirst(items)) {
    if (item.itunes_episodeType === 'trailer' || !playable(item.enclosures).length) {
      continue;
    }
    // Astro writes a page's file under its NFC name, so its slug is NFC too.
    // A title can be all punctuation.
    const plain = dasherize(item.title).normalize() || 'episode';
    let slug = plain;
    if (taken.has(slug)) {
      slug = `${plain}-${episodeNumber(item)?.toLowerCase() ?? 2}`;
    }
    while (taken.has(slug)) {
      const count = counts.get(plain) ?? 3;
      counts.set(plain, count + 1);
      slug = `${plain}-${count}`;
    }
    taken.add(slug);
    slugs[index] = slug;
  }
  return slugs;
}
