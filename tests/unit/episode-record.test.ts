import { afterEach, expect, it, vi } from 'vitest';

import { countTranscripts, episodeRecord } from 'starpod/src/lib/episode-record';
import type { Episode } from 'starpod/src/lib/rss';

const people = [{ id: 'al', img: null, isHost: true, name: 'Al' }];

vi.mock('starpod/src/lib/people', () => ({ creditsOf: async () => people }));
vi.mock('astro:content', () => ({ getCollection: async () => [] }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

const episode = {
  episodeNumber: '13',
  episodeSlug: 'flaky-13',
  transcriptUrl: 'https://example.com/flaky-13.vtt',
  transcriptType: 'text/vtt'
} as Episode;

const down = async () => {
  throw new Error('network down');
};
const up = async () =>
  new Response('WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nHello there.\n', {
    headers: { 'content-type': 'text/vtt' }
  });

it('gives every page of one build the same record, even after a failed download', async () => {
  vi.stubEnv('DEV', false);
  vi.stubGlobal('fetch', vi.fn(down));
  const first = await episodeRecord(episode);
  expect(first).toEqual({ episode, people, transcript: null });

  vi.stubGlobal('fetch', vi.fn(up));
  expect(await episodeRecord(episode)).toBe(first);
});

it('reads afresh for each request in dev', async () => {
  vi.stubGlobal('fetch', vi.fn(down));
  expect(await episodeRecord(episode)).toMatchObject({ transcript: null });

  vi.stubGlobal('fetch', vi.fn(up));
  expect(await episodeRecord(episode)).toMatchObject({
    people,
    transcript: { from: 'feed', text: '[00:00:01] Hello there.' }
  });
});

it('counts transcripts one download at a time', async () => {
  let running = 0;
  let most = 0;
  vi.stubGlobal('fetch', vi.fn(async () => {
    most = Math.max(most, ++running);
    await new Promise((done) => setTimeout(done, 5));
    running--;
    return up();
  }));
  const episodes = ['a', 'b', 'c'].map((slug) => ({
    ...episode,
    episodeSlug: `count-${slug}`,
    transcriptUrl: `https://example.com/count-${slug}.vtt`
  }));

  expect(await countTranscripts(episodes)).toBe(3);
  expect(most).toBe(1);
});
