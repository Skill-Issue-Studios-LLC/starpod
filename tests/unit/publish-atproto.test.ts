import { parse } from 'valibot';
import { describe, expect, it, vi } from 'vitest';

import { parseFeed } from 'starpod/src/lib/feed';

vi.mock('@bryanguffey/astro-standard-site', () => ({
  StandardSitePublisher: class {}
}));
vi.mock('../../starpod.config', () => ({ default: {} }));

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

  it('links each episode to its own page, where titles repeat or are taken', () => {
    const item = (title: string, day: number, rest = '<enclosure url="https://show.example/1.mp3"/>') =>
      `<item><title>${title}</title><description>Notes</description>
      <pubDate>0${day} Jan 2024 00:00:00 GMT</pubDate><itunes:episode>${day}</itunes:episode>${rest}</item>`;
    const xml = `<rss version="2.0"><channel><title>Show</title>
      ${item('Mail', 5)}${item('Contact', 4)}${item('A note', 3, '')}${item('Mail', 2)}
      ${item('Mail', 1, '<itunes:episodeType>trailer</itunes:episodeType><enclosure url="https://show.example/0.mp3"/>')}
    </channel></rss>`;
    expect(readEpisodes(xml).map(({ path }) => path)).toEqual(['/mail-5', '/contact-4', '/mail']);
  });
});
