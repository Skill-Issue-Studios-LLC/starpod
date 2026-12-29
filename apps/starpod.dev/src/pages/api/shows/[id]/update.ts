import type { APIRoute } from 'astro';

import { readEpisodes } from '../../../../server/feed';
import { accountOf, build, ownedShow, problem, tooMany } from '../../../../server/http';
import { canUpdate, underUpdateCap } from '../../../../server/limits';
import { canGoLive } from '../../../../server/plan';
import { Busy, OverLimit, rebuildPublished } from '../../../../server/publish';

export const prerender = false;

/** Rebuilds the published site from its feed as it is now, leaving unpublished changes alone. */
export const POST: APIRoute = async ({ params, locals }) => {
  const asked = await ownedShow(locals, params.id);
  if (asked instanceof Response) return asked;
  const account = accountOf(locals);
  const verdict = await canUpdate(account, asked);
  if (!verdict.ok) return tooMany(verdict);
  // Again: canUpdate may have found a Publish finished, which published it.
  const show = await ownedShow(locals, params.id);
  if (show instanceof Response) return show;
  if (!canGoLive(show.plan)) return problem('Your site is offline. Start or resume Standard to update it.', 402);
  const { published } = show;
  if (!published) return problem('Publish your site first.', 409);
  return build(async () => {
    // The settings page read the feed when it opened, maybe before the edit.
    await readEpisodes(published.rssFeed, 0);
    const deployment = await rebuildPublished(show, {
      check: async () => {
        const verdict = await underUpdateCap(account, show);
        if (!verdict.ok) throw new OverLimit(verdict);
      }
    });
    if (!deployment) throw new Busy('Your site is already being built. Try again once it’s done.');
    return deployment;
  });
};
