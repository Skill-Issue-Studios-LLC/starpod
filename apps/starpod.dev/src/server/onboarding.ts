// A new show: read its feed, find it an address, create it and start its
// first preview.
import { getShowBySlug } from './db/store';
import { draftFromFeed, forgetStale, readFeed } from './feed';
import { addShow, startPreview, type Account, type Refusal } from './limits';
import type { FeedSnapshot, Show } from './model';
import { deployPreview } from './publish';
import { slugify, slugProblem, SLUG_MAX } from '../lib/slug';

/** Podcast apps' own schemes and a bare domain both mean https. */
export function feedAddress(input: string): string {
  const text = input.trim();
  const swapped = text.replace(/^(feed|itpc|pcast|podcast):(\/\/)?/i, 'https://');
  return /^[a-z][a-z0-9+.-]*:/i.test(swapped) ? swapped : `https://${swapped}`;
}

// The feed read for the confirmation, kept briefly so creating the show
// does not read it (and ask Apple) a second time. A miss reads it again.
const recent = new Map<string, { feed: FeedSnapshot; at: number }>();
const KEEP_MS = 10 * 60_000;

export async function readNewFeed(ownerId: string, url: string): Promise<FeedSnapshot> {
  const key = `${ownerId} ${url}`;
  const kept = recent.get(key);
  if (kept && Date.now() - kept.at < KEEP_MS) return kept.feed;
  const feed = await readFeed(url);
  forgetStale(recent, KEEP_MS);
  recent.set(key, { feed, at: Date.now() });
  return feed;
}

export async function slugAvailable(slug: string): Promise<boolean> {
  return !slugProblem(slug) && !(await getShowBySlug(slug));
}

/** The title's address, else the first free one with a number on the end. */
export async function suggestSlug(title: string): Promise<string> {
  const words = slugify(title) || 'show';
  // Room for the longest suffix, a dash and four random characters.
  const base = (words.length < 3 ? `${words}-show` : words).slice(0, SLUG_MAX - 5).replace(/-+$/, '');
  for (const candidate of [base, `${base}-fm`, ...[2, 3, 4, 5, 6, 7, 8, 9].map((n) => `${base}-${n}`)]) {
    if (await slugAvailable(candidate)) return candidate;
  }
  for (;;) {
    const candidate = `${base}-${crypto.randomUUID().slice(0, 4)}`;
    if (await slugAvailable(candidate)) return candidate;
  }
}

/** Creates the show on a trial with its settings drafted from the feed, unless the account has its limit. */
export async function createShow(account: Account, slug: string, feed: FeedSnapshot): Promise<Show | Refusal> {
  const show: Show = {
    id: crypto.randomUUID(),
    ownerId: account.id,
    slug,
    feed,
    draft: draftFromFeed(feed),
    published: null,
    publication: null,
    projectId: null,
    claimToken: null,
    code: null,
    plan: { state: 'trial' }
  };
  const added = await addShow(account, show);
  return added.ok ? show : added;
}

/**
 * The first preview build. Its failure, or a limit's refusal, is not the
 * onboarding's: the show is made, and the settings page offers to retry.
 */
export async function firstPreview(account: Account, show: Show): Promise<void> {
  try {
    const started = await startPreview(account, show);
    if (!started.ok) {
      console.warn(`First preview of ${show.slug} refused: ${started.message}`);
      return;
    }
    await deployPreview(show, show.draft, started.reserved);
  } catch (error) {
    console.error(`First preview of ${show.slug} failed`, error);
  }
}
