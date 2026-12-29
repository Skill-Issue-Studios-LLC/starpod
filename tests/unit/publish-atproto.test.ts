import { parse } from 'valibot';
import { describe, expect, it, vi } from 'vitest';

import { parseFeed } from 'starpod/src/lib/feed';
import type { StarpodConfig } from 'starpod/src/utils/config';

vi.mock('@bryanguffey/astro-standard-site', () => ({
  StandardSitePublisher: class {}
}));
const site = vi.hoisted((): Pick<StarpodConfig, 'collections'> => ({}));
vi.mock('../../starpod.config', () => ({ default: site }));

vi.stubEnv('ATPROTO_HANDLE', '');
vi.spyOn(console, 'log').mockImplementation(() => {});

const { FeedSchema, readEpisodes } = await import(
  '../../scripts/publish-atproto-episodes'
);

const feed = (pubDate: string) => `<?xml version="1.0"?>
<rss version="2.0"><channel><title>Show</title>
  <item>
    <title>An episode</title>
    ${pubDate}
    <description>Notes</description>
    <enclosure url="https://show.example/1.mp3" type="audio/mpeg"/>
  </item>
</channel></rss>`;

describe('the ATProto publisher’s feed', () => {
  it('keeps an episode with a pubDate at its date', () => {
    const { items } = parse(
      FeedSchema,
      parseFeed(feed('<pubDate>Mon, 01 Jan 2024 00:00:00 GMT</pubDate>'))
    );
    expect(items[0].published).toBe(Date.parse('2024-01-01T00:00:00Z'));
  });

  it('dates an episode without a pubDate now, instead of failing the feed', () => {
    const before = Date.now();
    const { items } = parse(FeedSchema, parseFeed(feed('')));
    expect(items[0].published).toBeGreaterThanOrEqual(before);
    expect(items[0].published).toBeLessThanOrEqual(Date.now());
  });

  it('keeps an episode whose pubDate does not parse, so only it fails', () => {
    const { items } = parse(
      FeedSchema,
      parseFeed(feed('<pubDate>not a date</pubDate>'))
    );
    expect(items[0].published).toBeNaN();
  });

  it.each(['', '<description/>', '<description></description>'])(
    'publishes an episode with no notes: "%s"',
    (description) => {
      const xml = feed('').replace('<description>Notes</description>', description);
      expect(readEpisodes(xml).map((episode) => episode.description)).toEqual(['']);
    }
  );

  it('links each episode to the page the site has for it', async () => {
    const item = (title: string, day: number, rest = '<enclosure url="https://show.example/1.mp3"/>') =>
      `<item><title>${title}</title><description>Notes</description>
      <pubDate>0${day} Jan 2024 00:00:00 GMT</pubDate><itunes:episode>${day}</itunes:episode>${rest}</item>`;
    const xml = `<rss version="2.0"><channel><title>Show</title>
      ${item('Mail', 8)}${item('Contact', 7)}${item('A note', 6, '')}${item('1984', 5)}
      ${item('Raw &amp;amp;lt; stays', 4)}${item('Q&amp;amp;A', 3)}${item('Mail', 2)}
      ${item('Mail', 1, '<itunes:episodeType>trailer</itunes:episodeType><enclosure url="https://show.example/0.mp3"/>')}
    </channel></rss>`;
    vi.stubGlobal('fetch', async () => new Response(xml));
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { getAllEpisodes } = await import('starpod/src/lib/rss');
    const built = await getAllEpisodes({ rssFeed: 'https://show.example/feed' } as StarpodConfig);

    const paths = readEpisodes(xml).map(({ path }) => path);
    expect(paths).toEqual(built.map(({ episodeSlug }) => `/${episodeSlug}`));
    expect(paths).toEqual(['/mail-8', '/contact-7', '/1984', '/raw-lt-stays', '/qa', '/mail']);
  });

  it('moves an episode titled "Collections" as the site does, when it has some', () => {
    const xml = feed('<itunes:episode>7</itunes:episode>').replace('An episode', 'Collections');
    expect(readEpisodes(xml)[0]!.path).toBe('/collections');
    site.collections = [{ slug: 'all', title: 'All', match: ['show'] }];
    expect(readEpisodes(xml)[0]!.path).toBe('/collections-7');
    delete site.collections;
  });
});
