import type { APIRoute } from 'astro';

import {
  getEpisodeTranscriptText,
  prefetchFeedTranscripts
} from '../lib/episode-cues';
import { generateLlmsFullTxt } from '../lib/llms';
import { getAllEpisodes, getShowInfo } from '../lib/rss';
import starpodConfig from 'virtual:starpod/config';

export const GET: APIRoute = async ({ site }) => {
  const show = await getShowInfo();
  const episodes = await getAllEpisodes();

  void prefetchFeedTranscripts(episodes);

  const transcriptSlugs = new Set<string>();
  for (const episode of episodes) {
    if (await getEpisodeTranscriptText(episode)) {
      transcriptSlugs.add(episode.episodeSlug);
    }
  }

  const content = generateLlmsFullTxt(
    show,
    episodes,
    starpodConfig,
    transcriptSlugs,
    site
  );

  return new Response(content, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8'
    }
  });
};
