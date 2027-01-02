import type { APIRoute } from 'astro';
import * as v from 'valibot';

import { clientOf } from '../../server/agents';
import { FeedError } from '../../server/feed';
import { AppleId } from '../../server/find-show';
import { problem } from '../../server/http';
import { peekShow } from '../../server/peek';

export const prerender = false;

const Query = v.object({
  show: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(2000)),
  appleId: v.optional(AppleId)
});

/**
 * An answer every visitor would get alike, so the CDN may hold it: a repeat
 * of a popular show then costs no function at all. Five minutes, as the read
 * behind it is kept for (peek.ts).
 */
const SHARED = 'public, max-age=0, s-maxage=300';

/** A refusal is this client's, and a failure may not last: neither is anyone else's to be served. */
const MINE = 'no-store';

const answer = (body: object, cacheControl: string, status = 200, headers?: Record<string, string>) =>
  Response.json(body, {
    status,
    // A show's name and artwork belong to its podcaster, not to a search index.
    headers: { 'cache-control': cacheControl, 'x-robots-tag': 'noindex', ...headers }
  });

/**
 * The show behind the public preview page: its feed as a signed-out visitor
 * sees it, or the shows of that name to pick from. A GET, so the same show
 * asked for twice is served from the CDN; nothing it does writes anything.
 */
export const GET: APIRoute = async ({ request, url }) => {
  const query = v.safeParse(Query, Object.fromEntries(url.searchParams));
  if (!query.success) {
    return answer({ error: 'Type your show’s name, or paste a link to it.' }, MINE, 400);
  }
  try {
    const found = await peekShow(clientOf(request), query.output.show, query.output.appleId);
    if (!found.ok) {
      const after = found.retryAfterSeconds;
      return answer({ error: found.message }, MINE, 429, after > 0 ? { 'retry-after': String(after) } : undefined);
    }
    return answer('matches' in found ? { matches: found.matches } : { show: found.show }, SHARED);
  } catch (error) {
    if (error instanceof FeedError) return answer({ error: error.message }, MINE, 422);
    throw error;
  }
};

export const POST: APIRoute = () => problem('Ask for a show with GET.', 405, { allow: 'GET' });
