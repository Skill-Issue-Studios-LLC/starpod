import type { APIRoute } from 'astro';

import { ownedShow } from '../../../../server/http';
import { fetchPublic } from '../../../../server/public-fetch';

export const prerender = false;

// Raster images only: an SVG served from the dashboard's origin could run script there.
const RASTER = /^image\/(png|jpeg|gif|webp|avif)(;|$)/;

/**
 * The show's artwork from our origin, so the settings page can sample its
 * colours when the artwork's host does not allow cross-origin reads.
 */
export const GET: APIRoute = async ({ params, locals }) => {
  const show = await ownedShow(locals, params.id);
  if (show instanceof Response) return show;
  if (!show.feed.artwork) return new Response(null, { status: 404 });
  // The artwork URL comes from the feed: public addresses only, at most 10 MB.
  const response = await fetchPublic(show.feed.artwork, {
    timeout: 10_000,
    maxBytes: 10 * 1024 * 1024
  }).catch(() => null);
  const raster = RASTER.exec((response?.headers.get('content-type') ?? '').trim().toLowerCase());
  if (!response?.ok || !raster) {
    await response?.body?.cancel();
    return new Response(null, { status: 502 });
  }
  return new Response(response.body, {
    headers: {
      // Only the one type checked: a combined upstream value could name another after it.
      'content-type': `image/${raster[1]}`,
      'cache-control': 'private, max-age=3600',
      'x-content-type-options': 'nosniff'
    }
  });
};
