// What the public preview page (/preview) does: look a show up and read its
// feed for anybody, with no sign-in.
//
// Nothing here writes a show, a build, a hosting project or an account. A
// preview is a feed read and a stylesheet, so the only marks a visitor leaves
// are the counts that bound them. Those counts come first, before anything is
// fetched, and they are the visitor budget (limits.ts), apart from what
// signed-in people and agents may spend. A read is kept for a few minutes, so
// the same show asked for again costs nothing.
import { forgetStale, peekFeed, type Peek } from './feed';
import { findFeedUrl, readFound, type Match } from './find-show';
import { canLookUpShow, type Refusal } from './limits';
import { VISITOR } from './visitor';

/** Episodes a preview lists: the newest page of them, and no more read. */
export const PEEK_EPISODES = 6;

/** How long a feed's read answers again. Long enough for a visitor trying colors, short enough to stay true. */
const KEEP_MS = 5 * 60_000;

const reads = new Map<string, { at: number; read: Promise<Peek> }>();

/** The feed's read, from one at most KEEP_MS old. A failure is not kept. */
function recentPeek(url: string): Promise<Peek> {
  const kept = reads.get(url);
  if (kept && Date.now() - kept.at < KEEP_MS) return kept.read;
  const read = peekFeed(url, PEEK_EPISODES);
  read.catch(() => {
    if (reads.get(url)?.read === read) reads.delete(url);
  });
  forgetStale(reads, KEEP_MS);
  reads.set(url, { at: Date.now(), read });
  return read;
}

/** A show to preview, the shows of that name to pick from, or which cap refused. */
export type Peeked = { ok: true; show: Peek } | { ok: true; matches: Match[] } | Refusal;

/**
 * The show a signed-out visitor named, as the preview shows it. `client` is
 * the keyed client address (clientOf in agents.ts); its lookup is counted
 * before a single byte is fetched on its behalf, so nobody can make Studio
 * read addresses of their choosing for free. A FeedError says, in words for
 * the visitor, why there is no show.
 */
export async function peekShow(client: string, input: string, appleId?: string): Promise<Peeked> {
  const mayLookUp = await canLookUpShow(client, 'visitor');
  if (!mayLookUp.ok) return mayLookUp;
  const found = await findFeedUrl(VISITOR, input, appleId);
  if (!found.ok || 'matches' in found) return found;
  return { ok: true, show: await readFound(found, recentPeek) };
}
