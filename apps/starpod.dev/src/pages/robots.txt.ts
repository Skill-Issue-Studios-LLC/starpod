import type { APIRoute } from 'astro';

// The dashboard and the signed-in API are for customers. Everything else is
// open to every crawler, AI ones included — and the agent surface is for them:
// /api/v1 and /mcp are how an assistant builds a site for a show.
export const GET: APIRoute = ({ site }) =>
  new Response(`User-agent: *
Allow: /api/v1
Allow: /mcp
Disallow: /app
Disallow: /api/
Disallow: /preview?

Sitemap: ${new URL('/sitemap.xml', site)}
`);
