import type { APIRoute } from 'astro';

import { getCollections } from '../lib/collections';
import { prefetchFeedTranscripts } from '../lib/episode-cues';
import { episodeRecord, type EpisodeRecord } from '../lib/episode-record';
import { generateLlmsFullTxt } from '../lib/llms';
import { personUrls } from '../lib/person-pages';
import { getAllEpisodes, getShowInfo } from '../lib/rss';
import starpodConfig from 'virtual:starpod/config';

export const GET: APIRoute = async ({ site }) => {
  const show = await getShowInfo();
  const episodes = await getAllEpisodes();

  void prefetchFeedTranscripts(episodes);

  // One at a time: a record not yet prefetched downloads its own transcript,
  // outside the prefetch's limit on how many run at once.
  const records: Array<EpisodeRecord> = [];
  for (const episode of episodes) {
    records.push(await episodeRecord(episode));
  }

  const content = generateLlmsFullTxt(
    show,
    records,
    starpodConfig,
    site,
    await personUrls(site),
    await getCollections()
  );

  return new Response(content, {
    headers: {
      'Content-Type': 'text/plain; charset=utf-8'
    }
  });
};
