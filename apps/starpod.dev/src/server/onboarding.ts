// A new show: read its feed, find it an address, create it and start its
// first preview.
import { slugTaken, type Creation } from './db/store';
import { draftFromFeed, findAppleId, findFeed, forgetStale } from './feed';
import { addShowWithoutAccount, addShow, canAskApple, startPreview, type Account, type CreationRefusal, type Refusal } from './limits';
import type { FeedSnapshot, Show, Theme } from './model';
import { deployPreview } from './publish';
import { slugify, slugProblem, SLUG_MAX } from '../lib/slug';

// The feed read for the confirmation, kept briefly so creating the show
// does not read it (and ask Apple) a second time. A miss reads it again.
const recent = new Map<string, { feed: FeedSnapshot; at: number }>();
const KEEP_MS = 10 * 60_000;

/**
 * The feed at `url`, or linked from the page there, with its Apple Podcasts
 * id: `knownId`, else one found by its title. From a read at most `maxAgeMs`
 * old: ten minutes, unless told.
 */
export async function readNewFeed(account: Account, url: string, knownId?: string, maxAgeMs = KEEP_MS): Promise<FeedSnapshot> {
  const kept = recent.get(`${account.id} ${url}`);
  if (kept && Date.now() - kept.at < maxAgeMs) {
    if (knownId) kept.feed = { ...kept.feed, appleId: knownId };
    return kept.feed;
  }
  const read = await findFeed(url);
  const appleId =
    knownId ?? ((await canAskApple(account)).ok ? await findAppleId(read.title, read.url) : undefined);
  const feed = appleId ? { ...read, appleId } : read;
  forgetStale(recent, KEEP_MS);
  recent.set(`${account.id} ${feed.url}`, { feed, at: Date.now() });
  return feed;
}

export async function slugAvailable(slug: string): Promise<boolean> {
  return !slugProblem(slug) && !(await slugTaken(slug));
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

/**
 * Creates the show on a trial with its settings drafted from the feed, unless
 * the account has its limit. With `creation`, it is a site made for a show by
 * a caller with no account: it belongs to the house account, its claim link is
 * out from the start, and those caps apply in place of the trial one (limits.ts).
 * `theme` is the colors it starts in, such as the ones picked on /preview.
 */
export async function createShow(
  account: Account,
  slug: string,
  feed: FeedSnapshot,
  { creation, theme }: { creation?: Creation; theme?: Theme } = {}
): Promise<Show | Refusal | CreationRefusal> {
  const show: Show = {
    id: crypto.randomUUID(),
    ownerId: account.id,
    slug,
    feed,
    draft: draftFromFeed(feed, theme),
    published: null,
    publication: null,
    projectId: null,
    claimToken: creation?.claimToken ?? null,
    plan: { state: 'trial' }
  };
  const added = creation ? await addShowWithoutAccount(show, creation) : await addShow(account, show);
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
