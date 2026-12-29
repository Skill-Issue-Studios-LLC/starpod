import type { APIRoute } from 'astro';

import { prefetchFeedTranscripts } from '../lib/episode-cues';
import { countTranscripts } from '../lib/episode-record';
import { generateForLlmsMarkdown } from '../lib/llms';
import { getAllEpisodes, getShowInfo } from '../lib/rss';
import starpodConfig from 'virtual:starpod/config';

export const GET: APIRoute = async ({ site }) => {
  const show = await getShowInfo();
  const episodes = await getAllEpisodes();
  void prefetchFeedTranscripts(episodes);

  const markdown = generateForLlmsMarkdown(
    show,
    episodes,
    starpodConfig,
    site,
    await countTranscripts(episodes)
  );

  return new Response(markdown, {
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8'
    }
  });
};
