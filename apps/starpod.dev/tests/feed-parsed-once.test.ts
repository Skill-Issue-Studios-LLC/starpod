import { readFileSync } from 'node:fs';

import { beforeEach, expect, test, vi } from 'vitest';

import { peekFeed, readEpisodes } from '../src/server/feed';

// A long show's feed is megabytes: parsing it is most of what a read costs the server.
const parses = vi.hoisted(() => vi.fn());
vi.mock('starpod/feed', async (original) => {
  const { parseFeed } = await original<typeof import('starpod/feed')>();
  return {
    parseFeed: (xml: string) => {
      parses();
      return parseFeed(xml);
    }
  };
});

const xml = readFileSync('../../tests/fixture-site/feed/files/feed.xml', 'utf8');

beforeEach(() => {
  parses.mockClear();
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(xml));
});

test('reading a feed’s episodes parses it once', async () => {
  const { episodes, fingerprint } = await readEpisodes('https://once.example/feed.xml');
  expect(episodes).toHaveLength(70);
  expect(fingerprint).toBe('fixture-hero:71');
  expect(parses).toHaveBeenCalledTimes(1);
});

test('a signed-out preview parses the feed once', async () => {
  const peek = await peekFeed('https://once.example/feed.xml', 6);
  expect(peek.episodes).toHaveLength(6);
  expect(peek.episodeCount).toBe(70);
  expect(parses).toHaveBeenCalledTimes(1);
});
