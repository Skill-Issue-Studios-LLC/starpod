import type { APIRoute } from 'astro';

import { peopleIndexMarkdown } from '../lib/person-markdown';
import { hostsAndGuests } from '../lib/person-pages';
import { getShowInfo } from '../lib/rss';

export const GET: APIRoute = async ({ site }) =>
  new Response(
    peopleIndexMarkdown(await hostsAndGuests(), await getShowInfo(), site),
    { headers: { 'Content-Type': 'text/markdown; charset=utf-8' } }
  );
