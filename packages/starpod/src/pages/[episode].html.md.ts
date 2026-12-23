import type { APIRoute } from 'astro';

import { generateEpisodeMarkdown } from '../lib/llms';
import { getAllEpisodes, getShowInfo } from '../lib/rss';
import {
  getEpisodeTranscriptText,
  prefetchFeedTranscripts
} from '../lib/episode-cues';
import { guestNames } from '../lib/people';
import starpodConfig from 'virtual:starpod/config';

export async function getStaticPaths() {
  const allEpisodes = await getAllEpisodes();
  void prefetchFeedTranscripts(allEpisodes);

  return allEpisodes.flatMap((episode) =>
    [episode.episodeNumber, episode.episodeSlug]
      .filter((path) => path !== undefined)
      .map((path) => ({ params: { episode: path }, props: { episode } }))
  );
}

export const GET: APIRoute = async ({ props }) => {
  const { episode } = props;
  const show = await getShowInfo();

  const transcriptContent = await getEpisodeTranscriptText(episode);

  const guests = await guestNames(episode.episodeSlug);

  const markdown = generateEpisodeMarkdown(
    episode,
    show,
    starpodConfig,
    transcriptContent,
    guests
  );

  return new Response(markdown, {
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8'
    }
  });
};
