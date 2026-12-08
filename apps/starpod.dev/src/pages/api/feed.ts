import type { APIRoute } from 'astro';
import * as v from 'valibot';

import { episodeCount, FeedError } from '../../server/feed';
import { parseBody, problem } from '../../server/http';
import { feedAddress, readNewFeed, suggestSlug } from '../../server/onboarding';

export const prerender = false;

const Body = v.object({ url: v.pipe(v.string(), v.transform(feedAddress), v.url()) });

/** Reads a pasted feed for the onboarding's confirmation. */
export const POST: APIRoute = async ({ request, locals }) => {
  const body = await parseBody(request, Body);
  if (body instanceof Response) {
    return problem('That does not look like a web address. Paste the full feed link.', 400);
  }
  try {
    const feed = await readNewFeed(locals.signedIn.user.id, body.url);
    return Response.json({
      url: feed.url,
      title: feed.title,
      artwork: feed.artwork ?? null,
      author: feed.author ?? null,
      episodes: episodeCount(feed),
      hosts: feed.people.filter((person) => person.role === 'host').map((person) => person.name),
      apple: Boolean(feed.appleId),
      slug: await suggestSlug(feed.title)
    });
  } catch (error) {
    if (error instanceof FeedError) return problem(error.message, 422);
    throw error;
  }
};
