// What a feed's fingerprint covers, and when two of them mean the same feed.
import { createHash } from 'node:crypto';

import { decodeEntities } from 'starpod/src/lib/entities.ts';
import { episodeSlugs, playable } from 'starpod/src/lib/episode-slugs.ts';
import { supportLink } from 'starpod/src/lib/funding.ts';
import type { parseFeed } from 'starpod/feed';

/** URL parameters that change while the link stays the same: signatures, their expiry, and tracking. */
const VOLATILE = /^utm_|^x-(amz|goog)-|token|^(sig|signature|hmac|expires|expiry|exp|policy|key-pair-id|hdnts|hdnea|tk|se|st)$/i;
const stableUrl = (url: unknown) =>
  typeof url === 'string'
    ? url.replace(/\?([^#]*)/, (_, query: string) => {
        const kept = query.split('&').filter((param) => !VOLATILE.test(param.split('=')[0]));
        return kept.length > 0 ? `?${kept.join('&')}` : '';
      })
    : url;

/** Attributes that hold words, which stay as they are though they look like an address. */
const WORDS = /^(alt|title|aria-label)$/i;

/** A tag, and an attribute in one. Each takes a quoted value whole, so nothing inside one is read as markup. */
const TAG = /<[a-z](?:[^<>"']+|"[^"]*"|'[^']*')*/gi;
const ATTRIBUTE = /(?<![\w:-])([\w:-]+)\s*=\s*(["'])([^]*?)\2/g;

/** HTML with the address in each attribute made stable, and the words it shows left alone, whatever they look like. */
const stableHtml = (html: unknown) =>
  typeof html === 'string'
    ? html.replace(TAG, (tag) =>
        tag.replace(ATTRIBUTE, (whole, name: string, quote: string, value: string) =>
          WORDS.test(name) || !/^(https?:)?\/\//i.test(value)
            ? whole
            : `${name}=${quote}${stableUrl(value.replaceAll('&amp;', '&'))}${quote}`
        )
      )
    : html;

type Linked = { url?: string; type?: string };
const links = (value: Linked | Linked[] | undefined) =>
  [value ?? []].flat().map(({ url, type }) => [stableUrl(url), type]);

type Parsed = ReturnType<typeof parseFeed>;

/**
 * A hash of what src/lib/rss.ts in Starpod reads from the feed, as Starpod's
 * own parser gives it. Whatever else a host rewrites, such as
 * lastBuildDate or an enclosure's length, is left out. Covering anything
 * more or less gives every feed a new hash, which rebuilds every show.
 */
function contentHash({ title, description, image, language, categories, funding, items }: Parsed): string {
  const support = supportLink(funding, undefined);
  // An item with no slug, such as a trailer, isn't on the site. It can still move another's.
  const slugs = episodeSlugs(items.map((item) => ({ ...item, title: decodeEntities(String(item.title ?? '')) })));
  const episodes = items.flatMap((item, index) => (slugs[index] === undefined ? [] : [[
    slugs[index],
    item.guid ?? '',
    item.title,
    item.published,
    stableHtml(item.description ?? item.itunes_summary),
    stableHtml(item.content_encoded),
    item.itunes_duration,
    item.itunes_episode,
    item.itunes_episodeType,
    stableUrl(item.itunes_image?.href),
    links(playable(item.enclosures)),
    links(item.podcast_transcript),
    [stableUrl(item.video?.src), item.video?.type],
    item.people?.map(({ name, role, img, href }) => [name, role, stableUrl(img), stableUrl(href)]),
    [stableUrl(item.chapters?.url), item.chapters?.inline?.map(({ start, title, url }) => [start, title, stableUrl(url)])]
  ]]));
  return createHash('sha256')
    .update(JSON.stringify([
      title,
      stableHtml(description),
      stableUrl(image),
      language,
      categories,
      [support?.label, stableUrl(support?.url)],
      episodes
    ]))
    .digest('hex');
}

/** `<newest episode's guid>:<episode count>:<content hash>`. */
export const fingerprintOf = (feed: Parsed, newest: string) => `${newest}:${feed.items.length}:${contentHash(feed)}`;

const HASH = /:[0-9a-f]{64}$/;
/** The part that changes when an episode lands: all there was of a fingerprint saved before edits counted. */
export const withoutHash = (fingerprint: string) => fingerprint.replace(HASH, '');

/** Whether both are the same feed. One saved without a hash can't tell of edits, so only its episodes count. */
export const sameFingerprint = (a: string, b: string) =>
  HASH.test(a) && HASH.test(b) ? a === b : withoutHash(a) === withoutHash(b);
