import type { APIRoute } from 'astro';

import { getGuides } from '../lib/guides';

export const GET: APIRoute = async ({ site }) => {
  const guides = await getGuides();
  const pages = [
    { path: '/', updated: undefined },
    { path: '/about', updated: undefined },
    { path: '/agents', updated: undefined },
    { path: '/preview', updated: undefined },
    { path: '/guides', updated: undefined },
    { path: '/privacy', updated: undefined },
    { path: '/terms', updated: undefined },
    ...guides.map(({ id, data }) => ({ path: `/guides/${id}`, updated: data.updated ?? data.published }))
  ];
  const urls = pages.map(({ path, updated }) => {
    const lastmod = updated ? `<lastmod>${updated.toISOString().slice(0, 10)}</lastmod>` : '';
    return `<url><loc>${new URL(path, site)}</loc>${lastmod}</url>`;
  });
  return new Response(
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls.join('')}</urlset>\n`,
    { headers: { 'Content-Type': 'application/xml' } }
  );
};
