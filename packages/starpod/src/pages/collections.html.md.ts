import type { APIRoute } from 'astro';

import { getCollections } from '../lib/collections';
import { generateCollectionsMarkdown } from '../lib/llms';
import { getShowInfo } from '../lib/rss';

export const GET: APIRoute = async ({ site }) => {
  const collections = await getCollections();
  // A build writes no file for a response without a body.
  if (!collections.length) {
    return new Response(null, { status: 404 });
  }
  return new Response(generateCollectionsMarkdown(await getShowInfo(), collections, site), {
    headers: { 'Content-Type': 'text/markdown; charset=utf-8' }
  });
};
