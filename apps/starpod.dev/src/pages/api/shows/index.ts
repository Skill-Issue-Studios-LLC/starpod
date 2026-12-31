import type { APIRoute } from 'astro';
import * as v from 'valibot';

import { FeedError } from '../../../server/feed';
import { AppleId } from '../../../server/find-show';
import { accountOf, parseBody, problem, tooMany } from '../../../server/http';
import { ThemeSchema } from '../../../server/model';
import { canCreateShow } from '../../../server/limits';
import { createShow, firstPreview, readNewFeed, slugAvailable } from '../../../server/onboarding';

export const prerender = false;

const Body = v.object({
  url: v.pipe(v.string(), v.url()),
  appleId: v.optional(AppleId),
  slug: v.string(),
  /** The colors the site starts in, such as those picked on /preview. */
  theme: v.optional(ThemeSchema)
});

/** Creates a show from a feed the onboarding has read, and starts its first preview. */
export const POST: APIRoute = async ({ request, locals }) => {
  const body = await parseBody(request, Body);
  if (body instanceof Response) return body;
  const account = accountOf(locals);
  const verdict = await canCreateShow(account);
  if (!verdict.ok) return tooMany(verdict);
  if (!(await slugAvailable(body.slug))) {
    return problem('That address is taken or not allowed. Pick another.', 409);
  }
  let feed;
  try {
    feed = await readNewFeed(account, body.url, body.appleId);
  } catch (error) {
    if (error instanceof FeedError) return problem(error.message, 422);
    throw error;
  }
  const show = await createShow(account, body.slug, feed, { theme: body.theme });
  if ('ok' in show) return tooMany(show);
  await firstPreview(account, show);
  return Response.json({ id: show.id, slug: show.slug }, { status: 201 });
};
