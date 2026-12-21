import type { APIRoute } from 'astro';

// The app and its API are for signed-in customers. Everything else is open to
// every crawler, AI ones included.
export const GET: APIRoute = ({ site }) =>
  new Response(`User-agent: *
Disallow: /app
Disallow: /api/

Sitemap: ${new URL('/sitemap.xml', site)}
`);
