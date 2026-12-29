import type { APIRoute } from 'astro';

// The dashboard and the signed-in API are for customers. Everything else is
// open to every crawler, AI ones included — and the agent surface is for them:
// /api/v1 and /mcp are how an assistant builds a site for a show. A preview of
// somebody's show (/preview?show=…) is kept out of indexes by the noindex
// header in vercel.json, which a crawler has to be let in to read.
export const GET: APIRoute = ({ site }) =>
  new Response(`User-agent: *
Allow: /api/v1
Allow: /mcp
Disallow: /app
Disallow: /api/

Sitemap: ${new URL('/sitemap.xml', site)}
`);
