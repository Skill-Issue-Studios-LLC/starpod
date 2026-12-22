import { getEntry } from 'astro:content';
import type { APIRoute } from 'astro';

import { generateLlmsFullTxt } from '../lib/llms';
import { getAllEpisodes, getShowInfo } from '../lib/rss';
import starpodConfig from 'virtual:starpod/config';

export const GET: APIRoute = async ({ site }) => {
  const show = await getShowInfo();
  const episodes = await getAllEpisodes();

  const transcriptSlugs = new Set<string>();
  for (const episode of episodes) {
    const hasMarkdown =
      episode.episodeNumber &&
      episode.episodeNumber !== 'Bonus' &&
      (await getEntry('transcripts', episode.episodeNumber))?.body;
    if (hasMarkdown || episode.transcriptUrl) {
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
