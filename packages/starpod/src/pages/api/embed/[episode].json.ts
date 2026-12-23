import type { APIRoute, GetStaticPaths } from 'astro';

import type { EmbedEpisode } from '../../../lib/embed';
import { getAllEpisodes, getShowInfo, type Episode } from '../../../lib/rss';

/** One episode's title, length, audio and art, for the embed player. */
export const getStaticPaths: GetStaticPaths = async () =>
  (await getAllEpisodes()).map((episode) => ({
    params: { episode: episode.episodeSlug },
    props: { episode }
  }));

export const GET: APIRoute = async ({ props }) => {
  const { title, duration, audio, episodeThumbnail } = props.episode as Episode;
  const show = await getShowInfo();
  const embed: EmbedEpisode = {
    title,
    duration,
    audio: audio.src,
    // The srcset lists the show's smallest artwork first.
    art: episodeThumbnail ?? show.imageSrcset?.split(' ')[0] ?? show.image
  };
  return new Response(JSON.stringify(embed), {
    headers: { 'Content-Type': 'application/json; charset=utf-8' }
  });
};
