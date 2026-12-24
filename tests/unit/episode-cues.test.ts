import { afterEach, describe, expect, it, vi } from 'vitest';

import { getCollection } from 'astro:content';

import {
  getEpisodeCues,
  getEpisodeTranscriptText,
  prefetchFeedTranscripts
} from 'starpod/src/lib/episode-cues';
import type { Episode } from 'starpod/src/lib/rss';

vi.mock('astro:content', () => ({
  getCollection: vi.fn(async () => [
    { id: '7', body: '[00:00:05] **Al:** Timed and named.' },
    { id: '8', body: 'A transcript with no times.' },
    {
      id: 'a-bonus',
      filePath: 'src/content/transcripts/a-bonus.md',
      body: '[00:00:03] **Bo:** A bonus, by its slug.'
    },
    {
      id: 'old/nested-bonus',
      filePath: 'src/content/transcripts/old/nested-bonus.md',
      body: '[00:00:03] **Bo:** In a subfolder.'
    },
    {
      id: 'cafe',
      filePath: 'src/content/transcripts/cafe\u0301.md',
      body: '[00:00:03] **Bo:** Named in decomposed letters.'
    },
    { id: '20', body: 'Twenty, with no times.' },
    {
      id: 'twenty',
      filePath: 'src/content/transcripts/twenty.md',
      body: '[00:00:03] **Bo:** Timed, but 20.md wins.'
    }
  ])
}));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('prefetchFeedTranscripts', () => {
  it('downloads only the feed transcripts no timed markdown transcript replaces', async () => {
    vi.stubEnv('DEV', false);
    const fetchMock = vi.fn(async (_url: string) => ({
      ok: true,
      text: async () => '',
      headers: { get: () => null }
    }));
    vi.stubGlobal('fetch', fetchMock);
    const episode = (episodeNumber: string, transcriptUrl: string) =>
      ({ episodeNumber, transcriptUrl }) as Episode;

    await prefetchFeedTranscripts([
      episode('7', 'https://example.com/prefetch-7.vtt'),
      episode('8', 'https://example.com/prefetch-8.vtt'),
      episode('Bonus', 'https://example.com/prefetch-bonus.vtt')
    ]);

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'https://example.com/prefetch-8.vtt',
      'https://example.com/prefetch-bonus.vtt'
    ]);
  });

  it('downloads the feed transcript when the number-named file it uses is untimed', async () => {
    vi.stubEnv('DEV', false);
    const fetchMock = vi.fn(async (_url: string) => ({
      ok: true,
      text: async () => '',
      headers: { get: () => null }
    }));
    vi.stubGlobal('fetch', fetchMock);

    await prefetchFeedTranscripts([
      {
        episodeNumber: '20',
        episodeSlug: 'twenty',
        transcriptUrl: 'https://example.com/prefetch-20.vtt'
      } as Episode
    ]);

    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'https://example.com/prefetch-20.vtt'
    ]);
  });

  it('leaves an episode with neither transcript alone, and gives it no lines', async () => {
    vi.stubEnv('DEV', false);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const episode = {
      episodeNumber: '9',
      transcriptUrl: undefined
    } as unknown as Episode;

    await prefetchFeedTranscripts([episode]);

    expect(await getEpisodeCues(episode)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('getEpisodeCues', () => {
  it('leaves the failure to the lookups when the collection cannot be read', async () => {
    vi.mocked(getCollection).mockRejectedValueOnce(new Error('unreadable'));
    vi.stubGlobal('fetch', vi.fn());

    await expect(
      prefetchFeedTranscripts([{ episodeNumber: '7' } as Episode])
    ).resolves.toBeUndefined();
  });

  it('fails, rather than drop the transcript, when the collection cannot be read', async () => {
    vi.mocked(getCollection).mockRejectedValueOnce(new Error('unreadable'));

    await expect(
      getEpisodeCues({ episodeNumber: '7' } as Episode)
    ).rejects.toThrow('unreadable');
  });

  it('reads no transcript from a subfolder by slug', async () => {
    vi.stubGlobal('fetch', vi.fn());
    const episode = {
      episodeNumber: 'Bonus',
      episodeSlug: 'nested-bonus'
    } as unknown as Episode;

    expect(await getEpisodeCues(episode)).toBeNull();
  });

  it("reads a bonus episode's markdown transcript by its slug", async () => {
    vi.stubGlobal('fetch', vi.fn());
    const episode = {
      episodeNumber: 'Bonus',
      episodeSlug: 'a-bonus'
    } as unknown as Episode;

    expect(await getEpisodeCues(episode)).toEqual([
      expect.objectContaining({ n: 'Bo', s: 3 })
    ]);
  });

  it.each(['caf\u00e9', 'cafe\u0301'])(
    'finds a transcript whose file name writes an accent the other way (%j)',
    async (episodeSlug) => {
      vi.stubGlobal('fetch', vi.fn());
      const episode = { episodeNumber: 'Bonus', episodeSlug } as unknown as Episode;

      expect(await getEpisodeCues(episode)).toEqual([
        expect.objectContaining({ n: 'Bo', s: 3 })
      ]);
    }
  );

  it("gives the feed's lines when the markdown transcript has only timestamps", async () => {
    vi.mocked(getCollection).mockResolvedValueOnce([
      { id: '13', body: '[00:00] [00:10]\n' }
    ] as never);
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
      episodeNumber: '13',
      episodeSlug: 'timestamps-only-13',
      transcriptUrl: 'https://example.com/fallback-13.vtt',
      transcriptType: 'text/vtt'
    } as unknown as Episode;

    expect(await getEpisodeCues(episode)).toEqual([
      expect.objectContaining({ t: 'From the feed.' })
    ]);
  });
});

describe('getEpisodeTranscriptText', () => {
  it('gives no transcript when the feed transcript cannot be parsed', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        text: async () => 'null',
        headers: { get: () => 'application/json' }
      }))
    );
    const episode = {
      episodeNumber: '10',
      transcriptUrl: 'https://example.com/unparseable-10.json',
      transcriptType: 'application/json'
    } as unknown as Episode;

    expect(await getEpisodeTranscriptText(episode)).toBe('');
  });

  it('falls back to the feed transcript when the markdown one cleans to nothing', async () => {
    vi.mocked(getCollection).mockResolvedValueOnce([
      { id: '12', body: '[00:00:05]\n\n[00:01:00]\n' }
    ] as never);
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
      episodeNumber: '12',
      episodeSlug: 'empty-markdown-12',
      transcriptUrl: 'https://example.com/fallback-12.vtt',
      transcriptType: 'text/vtt'
    } as unknown as Episode;

    expect(await getEpisodeTranscriptText(episode)).toContain('From the feed.');
  });

  it('gives every page of one build the same answer, even after a failed download', async () => {
    vi.stubEnv('DEV', false);
    const fetchMock = vi.fn(async () => {
      throw new Error('network down');
    });
    vi.stubGlobal('fetch', fetchMock);
    const episode = {
      episodeNumber: '13',
      episodeSlug: 'flaky-13',
      transcriptUrl: 'https://example.com/flaky-13.vtt',
      transcriptType: 'text/vtt'
    } as unknown as Episode;

    const first = await getEpisodeTranscriptText(episode);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        text: async () =>
          'WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nToo late.\n',
        headers: { get: () => 'text/vtt' }
      }))
    );
    expect(await getEpisodeTranscriptText(episode)).toBe(first);
  });

  it('gives the feed transcript when it parses', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        text: async () =>
          'WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nHello there.\n',
        headers: { get: () => 'text/vtt' }
      }))
    );
    const episode = {
      episodeNumber: '11',
      transcriptUrl: 'https://example.com/parsed-11.vtt',
      transcriptType: 'text/vtt'
    } as unknown as Episode;

    expect(await getEpisodeTranscriptText(episode)).toContain('Hello there.');
  });
});
