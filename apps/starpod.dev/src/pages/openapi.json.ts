import type { APIRoute } from 'astro';

import { openApi } from '../lib/openapi';

// On demand, because the document names the origin it is served from, and
// because the caps it quotes live in the server's limits.ts.
export const prerender = false;

/** The OpenAPI document for /api/v1. */
export const GET: APIRoute = ({ url }) =>
  new Response(`${JSON.stringify(openApi(url.origin), null, 2)}\n`, {
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'public, max-age=3600' }
  });
