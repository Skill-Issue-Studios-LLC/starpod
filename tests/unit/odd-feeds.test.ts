/**
 * Every tag Starpod reads, written each odd way a feed host might write it,
 * one change at a time. Each feed must still build a site.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { StarpodConfig } from 'starpod/src/utils/config';

vi.mock('starpod/src/lib/optimize-episode-image', () => ({
  optimizeImage: async (image?: string) => image,
  optimizeImageSet: async (image?: string) => image && { src: image }
}));

const SHOW = [
  '<title>The Show</title>',
  '<description>About the show</description>',
  '<link>https://show.example</link>',
  '<itunes:image href="https://show.example/art.png"/>',
  '<image><url>https://show.example/cover.png</url></image>',
  '<podcast:funding url="https://show.example/give">Give</podcast:funding>'
];

const ITEM = [
  '<guid isPermaLink="false">ep-1</guid>',
  '<title>First Episode</title>',
  '<pubDate>Mon, 01 Jan 2024 00:00:00 GMT</pubDate>',
  '<description>Notes</description>',
  '<content:encoded>Longer notes</content:encoded>',
  '<itunes:summary>Summary</itunes:summary>',
  '<itunes:duration>600</itunes:duration>',
  '<itunes:episode>1</itunes:episode>',
  '<itunes:episodeType>full</itunes:episodeType>',
  '<itunes:image href="https://show.example/1.png"/>',
  '<enclosure url="https://show.example/1.mp3" type="audio/mpeg"/>',
  '<podcast:alternateEnclosure type="application/x-mpegURL"><podcast:source uri="https://show.example/1.m3u8"/></podcast:alternateEnclosure>',
  '<podcast:transcript url="https://show.example/1.vtt" type="text/vtt"/>',
  '<podcast:person role="guest">Ada Lovelace</podcast:person>',
  '<podcast:chapters url="https://show.example/1.json" type="application/json+chapters"/>'
];

type Tag = { where: 'item' | 'show'; name: string; xml: string };

const tagsOf = (where: Tag['where'], tags: Array<string>): Array<Tag> =>
  tags.map((xml) => ({ where, name: /^<([\w:]+)/.exec(xml)![1]!, xml }));
const TAGS = [...tagsOf('show', SHOW), ...tagsOf('item', ITEM)];
const TEXT_TAGS = TAGS.filter(({ xml }) => /^<[^>]*>[^<]+<\//.test(xml));

const withText = (xml: string, text: string) => xml.replace(/>[^<]*<\//, () => `>${text}</`);
const empty = ({ name }: Tag) => `<${name}></${name}>`;

const feedWith = (tag?: Tag, changed = '') => {
  const write = (where: Tag['where'], tags: Array<string>) =>
    tags.map((xml) => (tag?.where === where && tag.xml === xml ? changed : xml)).join('');
  return `<rss><channel>${write('show', SHOW)}<item>${write('item', ITEM)}</item></channel></rss>`;
};

const load = async (xml: string) => {
  vi.resetModules();
  vi.stubGlobal('fetch', async () => new Response(xml));
  const { getAllEpisodes, readShow } = await import('starpod/src/lib/rss');
  const config = { rssFeed: 'https://show.example/feed.xml' } as StarpodConfig;
  return { show: await readShow(config), episodes: await getAllEpisodes(config) };
};

type Site = Awaited<ReturnType<typeof load>>;

/** The site's fields that show a tag's text as the feed writes it. */
const SHOWN: Record<string, (site: Site) => Array<unknown>> = {
  'show title': ({ show }) => [show.title],
  'show description': ({ show }) => [show.description],
  'show podcast:funding': ({ show }) => [show.funding?.label],
  'item guid': ({ episodes }) => [episodes[0]?.id],
  'item title': ({ episodes }) => [episodes[0]?.title],
  'item description': ({ episodes }) => [episodes[0]?.description],
  'item content:encoded': ({ episodes }) => [episodes[0]?.content],
  'item podcast:person': ({ episodes }) => [episodes[0]?.people?.[0]?.name]
};

const expectUsable = ({ show, episodes }: Site) => {
  for (const field of ['title', 'description', 'image', 'link'] as const) {
    expect(show[field], `show.${field}`).toBeTypeOf('string');
  }
  for (const episode of episodes) {
    for (const field of ['id', 'title', 'content', 'description', 'episodeSlug'] as const) {
      expect(episode[field], `episode.${field}`).toBeTypeOf('string');
    }
    expect(episode.duration).toSatisfy(Number.isFinite);
    expect(episode.published).toSatisfy(Number.isFinite);
  }
  expect(JSON.stringify([show, episodes])).not.toMatch(/\[object|undefined|NaN/);
};

const label = ({ where, name }: Tag) => `${where} ${name}`;
const cases = (tags: Array<Tag>) => tags.map((tag) => [label(tag), tag] as const);

describe('a feed with one odd tag', () => {
  beforeEach(() => {
    vi.useFakeTimers({ now: Date.UTC(2024, 5, 1), toFake: ['Date'] });
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each(cases(TAGS))('reads the same with an attribute: %s', async (_, tag) => {
    const changed = tag.xml.replace(/^<[\w:]+/, '$& xml:lang="en"');
    expect(await load(feedWith(tag, changed))).toEqual(await load(feedWith()));
  });

  it.each(cases(TAGS))('reads the same with an empty one before it: %s', async (_, tag) => {
    expect(await load(feedWith(tag, empty(tag) + tag.xml))).toEqual(await load(feedWith()));
  });

  it.each(cases(TAGS.filter(({ name }) => name !== 'podcast:person')))(
    'reads the same with it repeated: %s',
    async (_, tag) => {
      expect(await load(feedWith(tag, tag.xml + tag.xml))).toEqual(await load(feedWith()));
    }
  );

  it.each(cases(TEXT_TAGS))('reads the same in CDATA on its own line: %s', async (_, tag) => {
    const [, text] = />([^<]*)<\//.exec(tag.xml)!;
    const changed = withText(tag.xml, `\n  <![CDATA[${text}]]>\n`);
    expect(await load(feedWith(tag, changed))).toEqual(await load(feedWith()));
  });

  it.each(cases(TAGS))(
    'builds without it, and the same with it empty: %s',
    async (_, tag) => {
      const site = await load(feedWith(tag));
      expectUsable(site);
      expect(site.episodes).toHaveLength(tag.name === 'enclosure' ? 0 : 1);
      expect(await load(feedWith(tag, empty(tag)))).toEqual(site);
    }
  );

  describe.each(['0', '007', '3.10', '1984', 'true', 'S01E02', 'UPPER'])('with the text %s', (text) => {
    it.each(cases(TEXT_TAGS))('builds, and shows it as written: %s', async (name, tag) => {
      const site = await load(feedWith(tag, withText(tag.xml, text)));
      expectUsable(site);
      expect(site.episodes).toHaveLength(1);
      for (const shown of SHOWN[name]?.(site) ?? []) {
        expect(shown).toBe(text);
      }
    });
  });

  it('names an episode without a title by its <itunes:title>, else "Episode"', async () => {
    const title = TAGS.find((tag) => label(tag) === 'item title');
    const named = await load(feedWith(title, '<itunes:title>First &amp;amp; Last</itunes:title>'));
    expect(named.episodes[0]).toMatchObject({ title: 'First & Last', episodeSlug: 'first-last' });
    const unnamed = await load(feedWith(title));
    expect(unnamed.episodes[0]).toMatchObject({ title: 'Episode', episodeSlug: 'episode' });
  });
});
