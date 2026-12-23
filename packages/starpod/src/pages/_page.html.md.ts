import type { APIRoute } from 'astro';
import pages from 'virtual:starpod/pages';

import { pageMarkdown } from '../lib/page-markdown';
import { allSponsors } from '../lib/sponsors';

export const GET: APIRoute = async ({ routePattern }) => {
  const page = pages.find(({ path }) => `/${path}.html.md` === routePattern)!;
  return new Response(await pageMarkdown(page, await allSponsors()), {
    headers: { 'Content-Type': 'text/markdown; charset=utf-8' }
  });
};
