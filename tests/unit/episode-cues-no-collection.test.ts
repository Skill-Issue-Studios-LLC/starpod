import { afterEach, expect, it, vi } from 'vitest';

import {
  getEpisodeCues,
  getEpisodeTranscriptText,
  getTranscriptEntry,
  prefetchFeedTranscripts
} from 'starpod/src/lib/episode-cues';
import type { Episode } from 'starpod/src/lib/rss';

const warn = vi.hoisted(() => vi.fn());

// Astro's own getCollection, over the empty store of a site that defines no
// collections.
vi.mock('astro:content', async () => {
  const { createGetCollection } = await import('astro/content/runtime');
  return {
    getCollection: createGetCollection({
      liveCollections: {},
      logger: { warn }
    } as never)
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it("uses the feed's transcripts on a site with no transcripts collection", async () => {
  vi.stubEnv('DEV', false);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      text: async () =>
        'WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nFrom the feed.\n',
      headers: { get: () => 'text/vtt' }
    }))
  );
  const episode = {
    episodeNumber: '1',
    episodeSlug: 'one',
    transcriptUrl: 'https://example.com/no-collection-1.vtt',
    transcriptType: 'text/vtt'
  } as Episode;

  await prefetchFeedTranscripts([episode]);
  expect(await getTranscriptEntry(episode)).toBeUndefined();
  expect(await getEpisodeCues(episode)).toEqual([
    expect.objectContaining({ s: 1 })
  ]);
  expect(await getEpisodeTranscriptText(episode)).toContain('From the feed.');
  // Astro warns on every read of a missing collection; a build reads it once.
  expect(warn).toHaveBeenCalledOnce();
});
