import type { APIRoute } from 'astro';

import { publishedShows } from '../../../server/db/store';
import { fetchFeed } from '../../../server/feed';
import { redeployIfFeedChanged } from '../../../server/publish';

export const prerender = false;

/**
 * Hourly (vercel.json): rebuilds each published show whose feed has a new
 * episode. Vercel sends CRON_SECRET as a bearer token. Without one set, only
 * `astro dev` answers: a deployed dashboard never lists its shows to anyone.
 */
export const GET: APIRoute = async ({ request }) => {
  const secret = process.env.CRON_SECRET;
  if (secret ? request.headers.get('authorization') !== `Bearer ${secret}` : !import.meta.env.DEV) {
    return new Response('Unauthorized', { status: 401 });
  }
  const results = await Promise.allSettled(
    (await publishedShows()).map(async (show) => {
      const { fingerprint } = await fetchFeed(show.feed.url);
      const deployment = await redeployIfFeedChanged(show.id, fingerprint);
      return { slug: show.slug, rebuilt: Boolean(deployment) };
    })
  );
  const shows = results.map((result) =>
    result.status === 'fulfilled' ? result.value : { error: String(result.reason) }
  );
  for (const result of results) {
    if (result.status === 'rejected') console.error('Feed check failed', result.reason);
  }
  return Response.json({ shows });
};
