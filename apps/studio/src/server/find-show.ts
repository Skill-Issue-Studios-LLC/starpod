// The onboarding's first step: whatever a podcaster knows their show by
// (its name, a link to it, its feed) becomes its feed, or shows to pick from.
import { parse as parseHost } from 'tldts';
import * as v from 'valibot';

import { deadListing } from '../lib/dead-listing';
import { FeedError } from './feed';
import { canAskApple, type Account, type Refusal } from './limits';
import type { FeedSnapshot } from './model';
import { readNewFeed } from './onboarding';
import { platform } from './platform';
import type { ListedShow } from './platform/types';

/** Apple's number for a show, as the onboarding hands it back. */
export const AppleId = v.pipe(v.string(), v.regex(/^\d{1,20}$/));

type Typed =
  | { kind: 'name'; name: string }
  | { kind: 'address'; url: string }
  | { kind: 'apple'; id: string; country?: string }
  | { kind: 'spotify' };

/** What someone typed: an address if it could be one, else a show's name. */
export function readTyped(input: string): Typed {
  const text = input.trim();
  const address = addressIn(text);
  if (!address) return { kind: 'name', name: text };
  if (!URL.canParse(address)) {
    throw new FeedError('That does not look like a web address. Paste the whole link, or type your show’s name.');
  }
  const { protocol, hostname, pathname } = new URL(address);
  if (protocol === 'spotify:' || /^(open\.spotify\.com|spotify\.link)$/.test(hostname)) return { kind: 'spotify' };
  if (/^(podcasts|itunes)\.apple\.com$/.test(hostname)) {
    const id = /\/id(\d+)/.exec(pathname)?.[1];
    const country = /^\/([a-z]{2})\//i.exec(pathname)?.[1];
    if (id) return { kind: 'apple', id, ...(country && { country }) };
  }
  return { kind: 'address', url: address };
}

function addressIn(text: string): string | null {
  // Podcast apps' own schemes mean https.
  const swapped = text.replace(/^(feed|itpc|pcast|podcast):\/\//i, 'https://');
  if (/^([a-z][a-z0-9+.-]*:\/\/|spotify:\S)/i.test(swapped)) return swapped;
  if (/\s/.test(text)) return null;
  const bare = text.replace(/^(feed|itpc|pcast|podcast):/i, '');
  // Only a real ending makes a host: "myshow.fm" is one, "Dr.Death" is a name.
  const { isIcann, isIp } = parseHost(bare);
  return isIcann || isIp ? `https://${bare}` : null;
}

const HOST_HAS_IT = 'Your podcast host shows it in your show’s settings.';

const APPLE_DOWN = `We could not search Apple Podcasts just now. Try again in a minute, or paste your show’s RSS feed address. ${HOST_HAS_IT}`;

/** Asks Apple, counted against the account. */
async function askApple<T>(account: Account, ask: () => Promise<T>): Promise<{ ok: true; answer: T } | Refusal> {
  const verdict = await canAskApple(account);
  if (!verdict.ok) return verdict;
  try {
    return { ok: true, answer: await ask() };
  } catch (error) {
    console.error(`[find-show] Apple did not answer: ${error}`);
    throw new FeedError(APPLE_DOWN);
  }
}

/** A show to pick, by the feed that picking it reads. */
export type Match = Pick<ListedShow, 'appleId' | 'title' | 'author' | 'artwork'> & { feedUrl: string };

/** Enough to hold the right one, few enough to look through. */
const MOST_MATCHES = 6;

/** A feed to read, with the Apple id to keep and, when Apple named it, whose listing it was. */
export type Feed = { ok: true; url: string; appleId?: string; listedAs?: string };

/**
 * The feed address whatever was typed means, or the shows of that name to
 * pick from; a FeedError says why there is neither. Nothing is fetched from
 * the feed itself here, so a caller reads it however it must.
 */
export async function findFeedUrl(
  account: Account,
  input: string,
  appleId?: string
): Promise<Feed | { ok: true; matches: Match[] } | Refusal> {
  const typed = readTyped(input);
  switch (typed.kind) {
    case 'spotify':
      throw new FeedError('Spotify doesn’t share a show’s feed, so type your show’s name instead.');
    case 'address':
      return { ok: true, url: typed.url, ...(appleId && { appleId }) };
    case 'apple': {
      const asked = await askApple(account, () => platform.directory.lookup(typed.id, typed.country));
      if (!asked.ok) return asked;
      if (!asked.answer?.feedUrl) {
        throw new FeedError('Apple Podcasts has no feed for that link. Type your show’s name, or paste its RSS feed address.');
      }
      return { ok: true, url: asked.answer.feedUrl, appleId: typed.id, listedAs: asked.answer.title };
    }
    case 'name': {
      const asked = await askApple(account, () => platform.directory.search(typed.name));
      if (!asked.ok) return asked;
      const matches = asked.answer
        .flatMap(({ appleId, title, author, artwork, feedUrl }) => (feedUrl ? [{ appleId, title, author, artwork, feedUrl }] : []))
        .slice(0, MOST_MATCHES);
      if (!matches.length) {
        throw new FeedError(
          `Apple Podcasts has no show by that name. Check the spelling, or paste your show’s RSS feed address. ${HOST_HAS_IT}`
        );
      }
      return { ok: true, matches };
    }
  }
}

/**
 * Reads the feed `found` names. Apple can hold an old address after a show
 * moves hosts, so a failure there says whose listing sent us.
 */
export async function readFound<T>(found: Feed, read: (url: string, appleId?: string) => Promise<T>): Promise<T> {
  try {
    return await read(found.url, found.appleId);
  } catch (error) {
    if (found.listedAs && error instanceof FeedError) throw new FeedError(deadListing(found.listedAs, error.message));
    throw error;
  }
}

/**
 * The show's feed, or the shows of that name; a FeedError says why there is
 * neither. `appleId` is the picked show's, when `input` is its feed.
 * `maxAgeMs` is readNewFeed's.
 */
export async function findShow(
  account: Account,
  input: string,
  appleId?: string,
  maxAgeMs?: number
): Promise<{ ok: true; feed: FeedSnapshot } | { ok: true; matches: Match[] } | Refusal> {
  const found = await findFeedUrl(account, input, appleId);
  if (!found.ok || 'matches' in found) return found;
  return { ok: true, feed: await readFound(found, (url, id) => readNewFeed(account, url, id, maxAgeMs)) };
}
