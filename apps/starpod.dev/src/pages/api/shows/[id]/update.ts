import type { APIRoute } from 'astro';

import { FeedError, readEpisodes } from '../../../../server/feed';
import { accountOf, build, ownedShow, problem, tooMany } from '../../../../server/http';
import { canUpdate } from '../../../../server/limits';
import { canGoLive } from '../../../../server/plan';
import { Busy, rebuildPublished } from '../../../../server/publish';

export const prerender = false;

/** Rebuilds the published site from its feed as it is now, leaving unpublished changes alone. */
export const POST: APIRoute = async ({ params, locals }) => {
  const show = await ownedShow(locals, params.id);
  if (show instanceof Response) return show;
  if (!canGoLive(show.plan)) return problem('Your site is offline. Start or resume Standard to update it.', 402);
  const { published } = show;
  if (!published) return problem('Publish your site first.', 409);
  const verdict = await canUpdate(accountOf(locals), show);
  if (!verdict.ok) return tooMany(verdict);
  try {
    // The settings page read the feed when it opened, maybe before the edit.
    await readEpisodes(published.rssFeed, 0);
  } catch (error) {
    if (error instanceof FeedError) return problem(error.message, 422);
    throw error;
  }
  return build(async () => {
    const deployment = await rebuildPublished(show);
    if (!deployment) throw new Busy('Your site is already being built. Try again once it’s done.');
    return deployment;
  });
};
