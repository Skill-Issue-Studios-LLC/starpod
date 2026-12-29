import type { APIRoute } from 'astro';

import { getEpisodeChapters, prefetchChapters } from '../lib/chapters';
import { prefetchFeedTranscripts } from '../lib/episode-cues';
import { episodeRecord } from '../lib/episode-record';
import { generateEpisodeMarkdown } from '../lib/llms';
import { personUrls } from '../lib/person-pages';
import { getAllEpisodes, getShowInfo } from '../lib/rss';

export async function getStaticPaths() {
  const allEpisodes = await getAllEpisodes();
  void prefetchFeedTranscripts(allEpisodes);
  prefetchChapters(allEpisodes);

  return allEpisodes.map((episode) => ({
    params: { episode: episode.episodeSlug },
    props: { episode }
  }));
}

export const GET: APIRoute = async ({ props, site }) => {
  const { episode } = props;
  const page = new URL(`/${episode.episodeSlug}`, site);
  const markdown = generateEpisodeMarkdown(
    await episodeRecord(episode),
    await getShowInfo(),
    {
      page: page.href,
      personUrl: await personUrls(site),
      chapters: await getEpisodeChapters(episode)
    }
  );

  return new Response(markdown, {
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8'
    }
  });
};
