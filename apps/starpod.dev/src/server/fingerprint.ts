// What a feed's fingerprint covers, and when two of them mean the same feed.
import { createHash } from 'node:crypto';

import { parseFeed } from 'starpod/src/lib/feed.ts';
import { extractGuids, extractPeopleByGuid, extractVideosByGuid } from 'starpod/src/lib/feed-media.ts';

/** URL parameters that change while the link stays the same: signatures, their expiry, and tracking. */
const VOLATILE = /^utm_|^x-(amz|goog)-|token|^(sig|signature|hmac|expires|expiry|exp|policy|key-pair-id|hdnts|hdnea|tk|se|st)$/i;
const withoutVolatile = (text: string) =>
  text.replace(/(?:[?&]|&amp;)([\w-]{1,40})=[^&"'<>\s\\]*/g, (param, name: string) => (VOLATILE.test(name) ? '' : param));

type Linked = { url?: string; type?: string };
const links = (value: Linked | Linked[] | undefined) =>
  [value ?? []].flat().map(({ url, type }) => [url, type]);

/**
 * A hash of what src/lib/rss.ts in Starpod reads from the feed, read with
 * Starpod's own parser. Whatever else a host rewrites, such as
 * lastBuildDate or an enclosure's length, is left out. Covering anything
 * more or less gives every feed a new hash, which rebuilds every show.
 */
function contentHash(xml: string): string {
  const { title, description, image, items } = parseFeed(xml);
  const guids = extractGuids(xml);
  const videos = extractVideosByGuid(xml);
  const people = extractPeopleByGuid(xml);
  const episodes = items.map((item, index) => {
    const guid = guids[index] ?? '';
    return [
      guid,
      item.title,
      item.published,
      item.description ?? item.itunes_summary,
      item.content_encoded,
      item.itunes_duration,
      item.itunes_episode,
      item.itunes_episodeType,
      item.itunes_image?.href,
      links(item.enclosures),
      links(item.podcast_transcript),
      videos.get(guid),
      people.get(guid)
    ];
  });
  return createHash('sha256')
    .update(withoutVolatile(JSON.stringify([title, description, image, episodes])))
    .digest('hex');
}

/** `<newest episode's guid>:<episode count>:<content hash>`. */
export const fingerprintOf = (xml: string, newest: string, count: number) => `${newest}:${count}:${contentHash(xml)}`;

const HASH = /:[0-9a-f]{64}$/;
/** The part that changes when an episode lands: all there was of a fingerprint saved before edits counted. */
export const episodesIn = (fingerprint: string) => fingerprint.replace(HASH, '');

/** Whether both are the same feed. One saved without a hash can't tell of edits, so only its episodes count. */
export const sameFingerprint = (a: string, b: string) =>
  HASH.test(a) && HASH.test(b) ? a === b : episodesIn(a) === episodesIn(b);
