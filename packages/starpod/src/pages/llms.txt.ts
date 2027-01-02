import type { APIRoute } from 'astro';

import { getCollections } from '../lib/collections';
import { generateLlmsTxt } from '../lib/llms';
import { getAllEpisodes, getShowInfo } from '../lib/rss';
import starpodConfig from 'virtual:starpod/config';

export const GET: APIRoute = async ({ site }) => {
  const show = await getShowInfo();
  const episodes = await getAllEpisodes();

  const recentEpisodes = episodes.slice(0, 10);

  const content = generateLlmsTxt(
    show,
    recentEpisodes,
    starpodConfig,
    site,
    await getCollections()
  );

  return new Response(content, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8'
    }
  });
};
