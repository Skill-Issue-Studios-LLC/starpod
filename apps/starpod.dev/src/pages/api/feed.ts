import type { APIRoute } from 'astro';
import * as v from 'valibot';

import { episodeCount, FeedError } from '../../server/feed';
import { AppleId, findShow } from '../../server/find-show';
import { accountOf, parseBody, problem, tooMany } from '../../server/http';
import { suggestSlug } from '../../server/onboarding';

export const prerender = false;

const Body = v.object({
  show: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(2000)),
  appleId: v.optional(AppleId)
});

/** Finds a show for the onboarding: its feed to confirm, or shows by that name to pick from. */
export const POST: APIRoute = async ({ request, locals }) => {
  const body = await parseBody(request, Body);
  if (body instanceof Response) return problem('Type your show’s name, or paste a link to it.', 400);
  try {
    const found = await findShow(accountOf(locals), body.show, body.appleId);
    if (!found.ok) return tooMany(found);
    if ('matches' in found) return Response.json({ matches: found.matches });
    const { feed } = found;
    return Response.json({
      feed: {
        url: feed.url,
        appleId: feed.appleId,
        title: feed.title,
        artwork: feed.artwork ?? null,
        author: feed.author ?? null,
        episodes: episodeCount(feed),
        hosts: feed.people.filter((person) => person.role === 'host').map((person) => person.name),
        slug: await suggestSlug(feed.title)
      }
    });
  } catch (error) {
    if (error instanceof FeedError) return problem(error.message, 422);
    throw error;
  }
};
