import type { APIRoute } from 'astro';

import { collectionPages } from '../lib/collections';
import {
  getEpisodeTranscriptText,
  prefetchFeedTranscripts
} from '../lib/episode-cues';
import { generateLlmsFullTxt } from '../lib/llms';
import { guestNames } from '../lib/people';
import { getAllEpisodes, getShowInfo } from '../lib/rss';
import starpodConfig from 'virtual:starpod/config';
import pages from 'virtual:starpod/pages';

export const GET: APIRoute = async ({ site }) => {
  const show = await getShowInfo();
  const episodes = await getAllEpisodes();

  void prefetchFeedTranscripts(episodes);

  const transcriptSlugs = new Set<string>();
  const guestsBySlug = new Map<string, Array<string>>();
  for (const episode of episodes) {
    if (await getEpisodeTranscriptText(episode)) {
      transcriptSlugs.add(episode.episodeSlug);
    }
    guestsBySlug.set(
      episode.episodeSlug,
      await guestNames(episode.episodeSlug)
    );
  }

  const content = generateLlmsFullTxt(
    show,
    episodes,
    starpodConfig,
    transcriptSlugs,
    site,
    guestsBySlug,
    [...pages, ...(await collectionPages())]
  );

  return new Response(content, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8'
    }
  });
};
