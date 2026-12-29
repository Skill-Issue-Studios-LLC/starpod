import { afterEach, describe, expect, it, vi } from 'vitest';

import { getCollection } from 'astro:content';

import {
  getEpisodeCues,
  getEpisodeTranscript,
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
    const fetchMock = vi.fn(async (_url: string) => new Response(''));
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
    const fetchMock = vi.fn(async (_url: string) => new Response(''));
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
      vi.fn(async () => new Response('WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nFrom the feed.\n', { headers: { 'content-type': 'text/vtt' } }))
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

describe('getEpisodeTranscript', () => {
  it("gives the site's markdown transcript, its text keeping the timestamps", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const episode = {
      episodeNumber: '7',
      transcriptUrl: 'https://example.com/unused-7.vtt'
    } as Episode;

    expect(await getEpisodeTranscript(episode)).toEqual({
      from: 'site',
      entry: expect.objectContaining({ id: '7' }),
      text: '[00:00:05] **Al:** Timed and named.'
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('gives no transcript when the feed transcript cannot be parsed', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('null', { headers: { 'content-type': 'application/json' } }))
    );
    const episode = {
      episodeNumber: '10',
      transcriptUrl: 'https://example.com/unparseable-10.json',
      transcriptType: 'application/json'
    } as unknown as Episode;

    expect(await getEpisodeTranscript(episode)).toBeNull();
  });

  it('falls back to the feed transcript when the markdown one cleans to nothing', async () => {
    vi.mocked(getCollection).mockResolvedValueOnce([
      { id: '12', body: '[00:00:05]\n\n[00:01:00]\n' }
    ] as never);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nFrom the feed.\n', { headers: { 'content-type': 'text/vtt' } }))
    );
    const episode = {
      episodeNumber: '12',
      episodeSlug: 'empty-markdown-12',
      transcriptUrl: 'https://example.com/fallback-12.vtt',
      transcriptType: 'text/vtt'
    } as unknown as Episode;

    expect(await getEpisodeTranscript(episode)).toMatchObject({
      from: 'feed',
      paragraphs: [{ text: 'From the feed.' }],
      text: '[00:00:01] From the feed.'
    });
  });

  it('gives the feed transcript when it parses', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nHello there.\n', { headers: { 'content-type': 'text/vtt' } }))
    );
    const episode = {
      episodeNumber: '11',
      transcriptUrl: 'https://example.com/parsed-11.vtt',
      transcriptType: 'text/vtt'
    } as unknown as Episode;

    expect(await getEpisodeTranscript(episode)).toMatchObject({
      from: 'feed',
      paragraphs: [{ text: 'Hello there.' }],
      text: '[00:00:01] Hello there.'
    });
  });

  describe('when downloads fail', () => {
    const cannedFetch = (failures: number) => {
      const fetchMock = vi.fn(async () => {
        if (fetchMock.mock.calls.length <= failures) {
          throw new Error('network down');
        }
        return new Response('WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nAt last.\n', {
          headers: { 'content-type': 'text/vtt' }
        });
      });
      vi.stubGlobal('fetch', fetchMock);
      return fetchMock;
    };
    const flaky = (name: string) =>
      ({
        episodeNumber: '14',
        transcriptUrl: `https://example.com/${name}.vtt`,
        transcriptType: 'text/vtt'
      }) as Episode;

    it.each([1, 2])('keeps what a build downloads after %i failed tries', async (failures) => {
      vi.stubEnv('DEV', false);
      const fetchMock = cannedFetch(failures);

      expect(await getEpisodeTranscript(flaky(`flaky-build-${failures}`))).toMatchObject({
        from: 'feed',
        paragraphs: [{ text: 'At last.' }],
        text: '[00:00:01] At last.'
      });
      expect(fetchMock).toHaveBeenCalledTimes(failures + 1);
    });

    it('warns once, naming the episode, the file and why, when every try fails', async () => {
      vi.stubEnv('DEV', false);
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      cannedFetch(Infinity);
      const episode = { ...flaky('dead'), title: 'Lost words' };

      expect(await getEpisodeTranscript(episode)).toBeNull();
      expect(await getEpisodeTranscript(episode)).toBeNull();
      expect(warn.mock.calls).toEqual([
        [
          expect.stringContaining(
            'Built "Lost words" without its transcript: https://example.com/dead.vtt could not be reached (network down).'
          )
        ]
      ]);
      warn.mockRestore();
    });

    it('does not warn when a retry succeeds, or when the feed names no transcript', async () => {
      vi.stubEnv('DEV', false);
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      cannedFetch(2);

      expect(await getEpisodeTranscript(flaky('flaky-quiet'))).not.toBeNull();
      expect(await getEpisodeTranscript({ episodeNumber: '15' } as Episode)).toBeNull();
      expect(warn).not.toHaveBeenCalled();
      warn.mockRestore();
    });

    it('tries once for a dev request', async () => {
      const fetchMock = cannedFetch(Infinity);

      expect(await getEpisodeTranscript(flaky('flaky-dev'))).toBeNull();
      expect(fetchMock).toHaveBeenCalledOnce();
    });
  });
});
