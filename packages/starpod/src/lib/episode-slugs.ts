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
  title: string;
  /** NaN when the date doesn't parse. */
  published?: number;
  itunes_episode?: number;
  itunes_episodeType?: string;
  enclosures: Array<Enclosure>;
}

const IMAGE = /\.(?:avif|gif|jpe?g|png|svg|webp)(?:[?#]|$)/i;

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
  // Without dates to go by, the last in the feed is the oldest.
  const oldestFirst = [...items.entries()]
    .filter(
      ([, item]) =>
        item.itunes_episodeType !== 'trailer' && playable(item.enclosures).length > 0
    )
    .reverse()
    .sort(([, a], [, b]) => (a.published || 0) - (b.published || 0));

  for (const [index, item] of oldestFirst) {
    const plain = dasherize(item.title);
    let slug = plain;
    if (taken.has(slug)) {
      slug = `${plain}-${episodeNumber(item)?.toLowerCase() ?? 2}`;
    }
    for (let count = 3; taken.has(slug); count++) {
      slug = `${plain}-${count}`;
    }
    taken.add(slug);
    slugs[index] = slug;
  }
  return slugs;
}
