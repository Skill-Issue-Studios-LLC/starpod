import type { APIRoute } from 'astro';

import { getAllEpisodes, getShowInfo } from '../../lib/rss';
import { toPlayable } from '../../utils/playable';

export const prerender = true;

/** The newest episodes, as the player's shelf plays them (media/board.ts). */
export const GET: APIRoute = async () => {
  const show = await getShowInfo();
  const newest = (await getAllEpisodes()).slice(0, 15);

  return new Response(
    JSON.stringify(newest.map((episode) => toPlayable(episode, show))),
    { headers: { 'Content-Type': 'application/json' } }
  );
};
