import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { StarpodConfig } from 'starpod/src/utils/config';

const FEED = `<rss version="2.0"><channel><title>The Show</title><description>About</description>
  <item><guid>ep-1</guid><title>All about React</title><description>Notes</description>
    <enclosure url="https://show.example/1.mp3" type="audio/mpeg"/></item>
</channel></rss>`;

const config = (word: string) =>
  ({
    hosts: [],
    rssFeed: 'https://feed.example/podcast.xml',
    collections: [{ slug: 'topic', title: 'Topic', match: [word] }]
  }) as unknown as StarpodConfig;

describe('the collections a site publishes', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    vi.resetModules();
    fetchMock.mockReset().mockImplementation(async () => new Response(FEED));
    vi.stubGlobal('fetch', fetchMock);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('are gathered again after the feed could not be read', async () => {
    fetchMock.mockImplementationOnce(async () => new Response('', { status: 503 }));
    const { getCollections } = await import('starpod/src/lib/collections');
    await expect(getCollections(config('react'))).rejects.toThrow('503');
    await expect(getCollections(config('react'))).resolves.toHaveLength(1);
  });

  it('tell the pages rendered on demand whether /collections was built', async () => {
    const published = async (word: string) => {
      vi.resetModules();
      const { readOnDemandData } = await import('starpod/src/on-demand');
      return (await readOnDemandData(config(word))).hasCollections;
    };
    expect(await published('react')).toBe(true);
    expect(await published('zebra')).toBe(false);
  });
});
