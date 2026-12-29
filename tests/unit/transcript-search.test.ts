import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { PaletteEpisode } from 'starpod/src/components/palette-episodes';
import type { TranscriptCue } from 'starpod/src/lib/cues';
import { writeShards } from 'starpod/src/lib/transcript-index';

/** A site of episodes with these lines, served from memory. */
function site(transcripts: Array<Array<TranscriptCue>>) {
  const shards = writeShards(transcripts.map((cues) => cues.map(({ t }) => t)));
  const files = new Map<string, unknown>([
    [
      '/transcript-index/index.json',
      {
        episodes: transcripts.map((_, i) => `episode-${i}`),
        transcribed: transcripts.filter((cues) => cues.length).length,
        shards: shards.map(({ first }, i) => [first, `${i}.txt`])
      }
    ],
    ...shards.map(({ text }, i): [string, unknown] => [
      `/transcript-index/${i}.txt`,
      text
    ]),
    ...transcripts.map((cues, i): [string, unknown] => [
      `/api/cues/episode-${i}.json`,
      cues
    ])
  ]);
  const fetch = vi.fn((url: string, init?: RequestInit) => {
    init?.signal?.throwIfAborted();
    const body = files.get(url);
    return Promise.resolve({
      ok: body !== undefined,
      status: body === undefined ? 404 : 200,
      json: async () => body,
      text: async () => body
    });
  });
  vi.stubGlobal('fetch', fetch);
  const episodes = transcripts.map(
    (_, i) => ({ id: `${i}`, episodeSlug: `episode-${i}` }) as PaletteEpisode
  );
  const asked = (path: RegExp) =>
    fetch.mock.calls.map(([url]) => url).filter((url) => path.test(url));
  return { files, episodes, asked };
}

const say = (t: string, s = 0, n?: string): TranscriptCue => ({ s, t, n });

/** The module afresh, with nothing loaded yet. */
async function load() {
  vi.resetModules();
  const { searchTranscripts } =
    await import('starpod/src/components/transcript-search');
  return (
    query: string,
    episodes: Array<PaletteEpisode>,
    signal = new AbortController().signal
  ) => searchTranscripts(query, episodes, signal);
}

const slugs = ({ hits }: { hits: Array<{ episode: PaletteEpisode }> }) =>
  hits.map(({ episode }) => episode.episodeSlug);

describe('searchTranscripts', () => {
  beforeEach(() => vi.stubEnv('DEV', false));
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it('finds the line where the words are said, its time and its speaker', async () => {
    const { episodes } = site([
      [say('Nothing here.')],
      [
        say('We use ember.', 5, 'Ada'),
        say('Then the ember octane release.', 62.7, 'Grace')
      ],
      [say('An octane number.'), say('An ember glows.', 9)]
    ]);
    const search = await load();
    // The last episode says both, but never together.
    expect(await search('ember octane', episodes)).toEqual({
      hits: [
        {
          episode: episodes[1],
          seconds: 62,
          speaker: 'Grace',
          line: [
            { text: 'Then the ', mark: false },
            { text: 'ember', mark: true },
            { text: ' ', mark: false },
            { text: 'octane', mark: true },
            { text: ' release.', mark: false }
          ]
        }
      ]
    });
  });

  it('prefers the words as typed to words that only start with them', async () => {
    const { episodes } = site([
      [say('Reaction times.', 1), say('We like React.', 20)]
    ]);
    const search = await load();
    const { hits } = await search('react', episodes);
    expect(hits[0]!.seconds).toBe(20);
  });

  it('puts the episodes that keep saying it first', async () => {
    const { episodes } = site([
      [say('rye'), ...Array(20).fill(say('corn'))],
      Array(20).fill(say('rye')),
      Array(3).fill(say('rye')),
      ...Array(4).fill([say('corn')])
    ]);
    const search = await load();
    expect(slugs(await search('rye', episodes))).toEqual([
      'episode-1',
      'episode-2',
      'episode-0'
    ]);
  });

  it('reads none for a word most episodes say', async () => {
    const { episodes, asked } = site([
      ...Array(8).fill([say('the rye')]),
      ...Array(4).fill([say('corn')]),
      []
    ]);
    const search = await load();
    expect(await search('rye', episodes)).toEqual({
      hits: [],
      tooMany: true
    });
    expect(asked(/cues/)).toEqual([]);
  });

  it('finds a short word though most episodes say a longer one it starts', async () => {
    const { episodes } = site([
      ...Array(12).fill([say('a bunch of rye')]),
      [say('bun is a runtime')],
      [say('the runtime is bun')]
    ]);
    const search = await load();
    expect(slugs(await search('bun', episodes))).toEqual(['episode-12', 'episode-13']);
    expect(slugs(await search('bun runtime', episodes))).toEqual(['episode-12', 'episode-13']);
    expect((await search('bunc', episodes)).tooMany).toBe(true);
  });

  it('reads eight episodes at most for words said apart', async () => {
    const { episodes, asked } = site([
      ...Array(30).fill([
        say('some'),
        ...Array(8)
          .fill([say('rye'), say('corn')])
          .flat()
      ]),
      ...Array(30).fill([say('some')])
    ]);
    const search = await load();
    expect(await search('rye corn', episodes)).toEqual({
      hits: [],
      tooMany: true
    });
    expect(asked(/cues/)).toHaveLength(8);
  });

  it('downloads each file once', async () => {
    const { episodes, asked } = site([[say('rye')], [say('corn')]]);
    const search = await load();
    await search('ry', episodes);
    await search('rye', episodes);
    expect(asked(/./)).toEqual([
      '/transcript-index/index.json',
      '/transcript-index/0.txt',
      '/api/cues/episode-0.json'
    ]);
  });

  it('leaves out an episode whose transcript fails to load', async () => {
    const { files, episodes } = site([[say('rye')], [say('rye')]]);
    files.delete('/api/cues/episode-0.json');
    const search = await load();
    expect(slugs(await search('rye', episodes))).toEqual(['episode-1']);
  });

  it('fails when the only episodes that could answer fail to load', async () => {
    const { files, episodes } = site([[say('rye')], [say('corn')]]);
    files.delete('/api/cues/episode-0.json');
    const search = await load();
    await expect(search('rye', episodes)).rejects.toThrow('404');
  });

  it('stops when canceled, and the next search still answers', async () => {
    const { episodes, asked } = site([[say('rye')]]);
    const search = await load();
    await expect(
      search('rye', episodes, AbortSignal.abort())
    ).rejects.toThrow();
    expect(asked(/cues/)).toEqual([]);
    expect(slugs(await search('rye', episodes))).toEqual(['episode-0']);
  });

  it('cancels a stalled download of the manifest, and asks again', async () => {
    const { episodes, asked } = site([[say('rye')]]);
    const answer = fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn(
        (_url: string, init?: RequestInit) =>
          new Promise((_, reject) =>
            init?.signal?.addEventListener('abort', () =>
              reject(init.signal!.reason)
            )
          )
      )
    );
    const search = await load();
    const typing = new AbortController();
    const stalled = search('ry', episodes, typing.signal);
    typing.abort();
    await expect(stalled).rejects.toThrow('abort');
    vi.stubGlobal('fetch', answer);
    expect(slugs(await search('rye', episodes))).toEqual(['episode-0']);
    expect(asked(/index\.json/)).toHaveLength(1);
  });

  it('finds the episode in a list from before a deploy that moved it', async () => {
    const { episodes } = site([
      [say('A new one says rye.')],
      [say('corn')],
      [say('This one says rye.')]
    ]);
    const search = await load();
    const [, corn, rye] = episodes;
    const gone = { id: 'gone', episodeSlug: 'gone' } as PaletteEpisode;
    // As many as the site has now, one of them since replaced.
    expect(slugs(await search('rye', [gone, rye!, corn!]))).toEqual([
      'episode-2'
    ]);
  });

  it('lists episodes that share a page once', async () => {
    const { files, episodes } = site([[say('rye')], [say('rye')]]);
    const index = files.get('/transcript-index/index.json') as object;
    files.set('/transcript-index/index.json', {
      ...index,
      episodes: ['episode-0', 'episode-0']
    });
    const twins = episodes.map((episode) => ({
      ...episode,
      episodeSlug: 'episode-0'
    }));
    const search = await load();
    expect((await search('rye', twins)).hits).toHaveLength(1);
  });

  it('loads the manifest again after a deploy renames the shards', async () => {
    const { files, episodes } = site([[say('rye')]]);
    const text = files.get('/transcript-index/0.txt');
    files.delete('/transcript-index/0.txt');
    const search = await load();
    await expect(search('rye', episodes)).rejects.toThrow('404');
    files.set('/transcript-index/new.txt', text);
    files.set('/transcript-index/index.json', {
      episodes: ['episode-0'],
      transcribed: 1,
      shards: [['rye', 'new.txt']]
    });
    expect(slugs(await search('rye', episodes))).toEqual(['episode-0']);
  });

  it('asks for nothing under astro dev, for no words, or for one letter', async () => {
    const { episodes, asked } = site([[say('a rye')]]);
    const search = await load();
    expect(await search('', episodes)).toEqual({ hits: [] });
    expect(await search('a', episodes)).toEqual({ hits: [] });
    vi.stubEnv('DEV', true);
    expect(await search('rye', episodes)).toEqual({ hits: [] });
    expect(asked(/./)).toEqual([]);
  });
});

describe('markLine', () => {
  it('marks whole words and cuts a long opening', async () => {
    const { markLine } =
      await import('starpod/src/components/transcript-search');
    expect(markLine('Kubernetes, mostly.', 'kube')).toEqual([
      { text: 'Kubernetes', mark: true },
      { text: ', mostly.', mark: false }
    ]);
    const parts = markLine(`${'so anyway '.repeat(20)}the rye is good`, 'rye');
    expect(parts[0]!.text).toMatch(/^…(so|anyway) /);
    expect(parts[0]!.text.length).toBeLessThan(45);
    expect(parts[1]).toEqual({ text: 'rye', mark: true });
    // Nowhere to cut before a match deep in one long word.
    const long = `${'x'.repeat(60)}-rye bread`;
    expect(markLine(long, 'rye')[1]).toEqual({ text: 'rye', mark: true });
  });
});
