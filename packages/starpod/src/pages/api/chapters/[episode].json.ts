import type { APIRoute, GetStaticPaths } from 'astro';

import { getEpisodeChapters, prefetchChapters } from '../../../lib/chapters';
import { getAllEpisodes, type Episode } from '../../../lib/rss';

/**
 * One episode's chapters as a Podcasting 2.0 JSON chapters file, which the
 * player fetches when the episode loads. An episode without any has an
 * empty list.
 */
export const getStaticPaths: GetStaticPaths = async () => {
  const episodes = await getAllEpisodes();
  prefetchChapters(episodes);
  return episodes.map((episode) => ({
    params: { episode: episode.episodeSlug },
    props: { episode }
  }));
};

export const GET: APIRoute = async ({ props }) => {
  const { chapters } = await getEpisodeChapters(props.episode as Episode);
  return new Response(
    JSON.stringify({
      version: '1.2.0',
      chapters: chapters.map(({ start, title, url }) => ({
        startTime: start,
        title,
        url
      }))
    }),
    { headers: { 'Content-Type': 'application/json; charset=utf-8' } }
  );
};
