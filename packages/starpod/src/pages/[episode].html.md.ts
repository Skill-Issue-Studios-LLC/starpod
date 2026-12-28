import type { APIRoute } from 'astro';

import { prefetchFeedTranscripts } from '../lib/episode-cues';
import { episodeRecord } from '../lib/episode-record';
import { generateEpisodeMarkdown } from '../lib/llms';
import { getAllEpisodes, getShowInfo } from '../lib/rss';

export async function getStaticPaths() {
  const allEpisodes = await getAllEpisodes();
  void prefetchFeedTranscripts(allEpisodes);

  return allEpisodes.map((episode) => ({
    params: { episode: episode.episodeSlug },
    props: { episode }
  }));
}

export const GET: APIRoute = async ({ props }) => {
  const markdown = generateEpisodeMarkdown(
    await episodeRecord(props.episode),
    await getShowInfo()
  );

  return new Response(markdown, {
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8'
    }
  });
};
