import type { APIRoute } from 'astro';

import { ownedShow } from '../../../../server/http';

export const prerender = false;

/**
 * The show's artwork from our origin, so the settings page can sample its
 * colours when the artwork's host does not allow cross-origin reads.
 */
export const GET: APIRoute = async ({ params, locals }) => {
  const show = await ownedShow(locals, params.id);
  if (show instanceof Response) return show;
  if (!show.feed.artwork) return new Response(null, { status: 404 });
  const response = await fetch(show.feed.artwork, { signal: AbortSignal.timeout(10_000) }).catch(() => null);
  const type = response?.headers.get('content-type') ?? '';
  if (!response?.ok || !type.startsWith('image/')) return new Response(null, { status: 502 });
  return new Response(response.body, {
    headers: { 'content-type': type, 'cache-control': 'private, max-age=3600' }
  });
};
