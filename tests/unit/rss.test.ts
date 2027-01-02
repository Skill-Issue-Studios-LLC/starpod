import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { StarpodConfig } from 'starpod/src/utils/config';

vi.mock('starpod/src/lib/optimize-episode-image', () => ({
  optimizeImage: async (image?: string) => image,
  optimizeImageSet: async (image?: string) => image && { src: image }
}));

const config = {
  rssFeed: 'https://feed.example/podcast.xml'
} as StarpodConfig;

const FEED = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:itunes="http://www.itunes.com/dtds/podcast-1.0.dtd" xmlns:podcast="https://podcastindex.org/namespace/1.0">
  <channel>
    <title>The Show</title>
    <description>About the show</description>
    <link>https://show.example</link>
    <itunes:image href="https://show.example/art.png"/>
    <item>
      <guid isPermaLink="false">ep-1</guid>
      <title>First Episode</title>
      <pubDate>Mon, 01 Jan 2024 00:00:00 GMT</pubDate>
      <description>Notes</description>
      <itunes:duration>600</itunes:duration>
      <itunes:episode>1</itunes:episode>
      <itunes:episodeType>full</itunes:episodeType>
      <enclosure url="https://show.example/1.mp3" type="audio/mpeg"/>
      <podcast:alternateEnclosure type="application/x-mpegURL">
        <podcast:source uri="https://show.example/1.m3u8"/>
      </podcast:alternateEnclosure>
      <podcast:person role="guest">Ada Lovelace</podcast:person>
    </item>
  </channel>
</rss>`;

async function loadRss() {
  vi.resetModules();
  return import('starpod/src/lib/rss');
}

describe('the feed', () => {
  const fetchMock = vi.fn();

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('leaves out an item with nothing to play, and says so', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const item = '<item><title>A note</title></item>';
    fetchMock.mockImplementation(async () => new Response(FEED.replace('<item>', `${item}<item>`)));
    const { getAllEpisodes } = await loadRss();
    expect((await getAllEpisodes(config)).map(({ title }) => title)).toEqual(['First Episode']);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('A note'));
    warn.mockRestore();
  });

  it('plays the file, not a cover listed before it', async () => {
    fetchMock.mockImplementation(async () =>
      new Response(FEED.replace(/<enclosure[^>]*>/, '<enclosure url="https://show.example/cover.jpg?w=1"/><enclosure url="https://show.example/one"/>'))
    );
    const { getAllEpisodes } = await loadRss();
    const [episode] = await getAllEpisodes(config);
    expect(episode!.audio.src).toBe('https://show.example/one');
  });

  it('is fetched once for the show, its episodes, and their video and people', async () => {
    fetchMock.mockImplementation(async () => new Response(FEED));
    const { getAllEpisodes, getShowInfo } = await loadRss();

    const [show, episodes] = await Promise.all([
      getShowInfo(config),
      getAllEpisodes(config),
      getAllEpisodes(config)
    ]);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(show.title).toBe('The Show');
    expect(episodes).toHaveLength(1);
    expect(episodes[0].video?.src).toBe('https://show.example/1.m3u8');
    expect(episodes[0].people?.map((person) => person.name)).toEqual([
      'Ada Lovelace'
    ]);
  });

  it('is fetched again after a failed fetch', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response('', { status: 503 }))
      .mockImplementation(async () => new Response(FEED));
    const { getAllEpisodes } = await loadRss();

    await expect(getAllEpisodes(config)).rejects.toThrow('503');
    await expect(getAllEpisodes(config)).resolves.toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('is fetched with a deadline, and says so when it runs out', async () => {
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      expect(init?.signal).toBeInstanceOf(AbortSignal);
      throw new DOMException('The operation timed out.', 'TimeoutError');
    });
    const { getAllEpisodes } = await loadRss();

    await expect(getAllEpisodes(config)).rejects.toThrow(
      'Fetching the feed https://feed.example/podcast.xml timed out after 30s'
    );
  });

  it('names the address and the cause when it cannot be reached', async () => {
    fetchMock.mockRejectedValue(
      new TypeError('fetch failed', {
        cause: new Error('getaddrinfo ENOTFOUND feed.example')
      })
    );
    const { getAllEpisodes } = await loadRss();

    await expect(getAllEpisodes(config)).rejects.toThrow(
      /https:\/\/feed\.example\/podcast\.xml could not be reached: getaddrinfo ENOTFOUND feed\.example\.\nCheck rssFeed in starpod\.config\.ts/
    );
  });

  it('says which address to use when there is no feed at this one', async () => {
    fetchMock.mockImplementation(async () => new Response('', { status: 404 }));
    const { getAllEpisodes } = await loadRss();

    await expect(getAllEpisodes(config)).rejects.toThrow(
      /failed: 404\.\nThere is no feed at that address\./
    );
  });

  it.each([
    '<rss><channel><title>Show</title><item><title>One</title></item><item><ti',
    '<feed xmlns="http://www.w3.org/2005/Atom"><title>Show</title><entry>'
  ])('refuses a feed that stops partway, which would drop episodes: %s', async (body) => {
    fetchMock.mockImplementation(async () => new Response(body));
    const { getAllEpisodes } = await loadRss();

    await expect(getAllEpisodes(config)).rejects.toThrow(
      /The feed https:\/\/feed\.example\/podcast\.xml stops partway/
    );
  });

  it.each(['<rss><channel /></rss>', '<rss><channel/></rss>', '<rss><channel></channel></rss>'])(
    'takes an empty feed as whole: %s',
    async (body) => {
      fetchMock.mockImplementation(async () => new Response(body));
      const { fetchFeedXml } = await loadRss();

      await expect(fetchFeedXml('https://feed.example/podcast.xml')).resolves.toBe(body);
    }
  );

  it('names the address of a web page given in place of a feed', async () => {
    fetchMock.mockImplementation(async () => new Response('<html><body>Hi</body></html>'));
    const { getAllEpisodes } = await loadRss();

    await expect(getAllEpisodes(config)).rejects.toThrow(
      /What https:\/\/feed\.example\/podcast\.xml sent could not be read as a podcast feed: .*\nSet rssFeed/
    );
  });

  describe('items real feeds send', () => {
    async function episodesOf(...items: Array<string>) {
      const feed = FEED.replace(
        '  </channel>',
        `${items.join('\n')}\n  </channel>`
      );
      fetchMock.mockImplementation(async () => new Response(feed));
      const { getAllEpisodes } = await loadRss();
      return getAllEpisodes(config);
    }

    // A well-formed item, from which each case swaps or drops one tag.
    function item(guid: string, edit: (xml: string) => string = (xml) => xml) {
      return edit(`<item>
        <guid isPermaLink="false">${guid}</guid>
        <title>Episode ${guid}</title>
        <pubDate>Tue, 02 Jan 2024 00:00:00 GMT</pubDate>
        <description>Notes</description>
        <itunes:duration>60</itunes:duration>
        <itunes:episode>2</itunes:episode>
        <itunes:episodeType>full</itunes:episodeType>
        <enclosure url="https://show.example/${guid}.mp3" type="audio/mpeg"/>
      </item>`);
    }

    function duration(value: string) {
      return (xml: string) =>
        xml.replace(/<itunes:duration>.*<\/itunes:duration>/, value);
    }

    it('reads an itunes:duration as seconds, clock-style or bare', async () => {
      const episodes = await episodesOf(
        item('hms', duration('<itunes:duration>01:02:03</itunes:duration>')),
        item('ms', duration('<itunes:duration>12:34</itunes:duration>')),
        item('long-ms', duration('<itunes:duration>62:03</itunes:duration>')),
        item('none', duration(''))
      );

      expect(
        Object.fromEntries(
          episodes.map((episode) => [episode.id, episode.duration])
        )
      ).toEqual({ 'ep-1': 600, hms: 3723, ms: 754, 'long-ms': 3723, none: 0 });
    });

    it('keeps an item with no guid, identified by its enclosure', async () => {
      const episodes = await episodesOf(
        item('no-guid', (xml) => xml.replace(/<guid.*<\/guid>/, ''))
      );

      expect(episodes.map((episode) => episode.id)).toEqual([
        'ep-1',
        'https://show.example/no-guid.mp3'
      ]);
    });

    it('keeps a guid with no attributes, and finds its video by it', async () => {
      const episodes = await episodesOf(
        item('plain', (xml) =>
          xml.replace(
            /<guid.*<\/guid>/,
            `<guid>plain</guid>
            <podcast:alternateEnclosure type="video/mp4">
              <podcast:source uri="https://show.example/plain.mp4"/>
            </podcast:alternateEnclosure>`
          )
        )
      );

      expect(episodes[1].id).toBe('plain');
      expect(episodes[1].video?.src).toBe('https://show.example/plain.mp4');
    });

    it('keeps ids, videos and people with their items when notes or comments hold an <item>', async () => {
      const own = (id: string) =>
        item(id, (xml) =>
          xml
            .replace(
              '<description>Notes</description>',
              '<description><![CDATA[Every <item><guid>fake</guid> needs a guid]]></description>\n<!-- <item><guid>hidden</guid></item> -->'
            )
            .replace(
              /<\/item>$/,
              `<podcast:alternateEnclosure type="video/mp4"><podcast:source uri="https://show.example/${id}.mp4"/></podcast:alternateEnclosure>
              <podcast:person>Guest ${id}</podcast:person></item>`
            )
        );
      const episodes = await episodesOf(own('a'), own('b'));

      expect(
        episodes
          .slice(1)
          .map(({ id, title, video, people }) => [
            id,
            title,
            video?.src,
            people?.[0].name
          ])
      ).toEqual([
        ['a', 'Episode a', 'https://show.example/a.mp4', 'Guest a'],
        ['b', 'Episode b', 'https://show.example/b.mp4', 'Guest b']
      ]);
    });

    it('keeps an all-digit title as text', async () => {
      const episodes = await episodesOf(
        item('digits', (xml) =>
          xml.replace(/<title>.*<\/title>/, '<title>1984</title>')
        )
      );

      expect(episodes[1].title).toBe('1984');
      expect(episodes[1].episodeSlug).toBe('1984');
    });

    it('treats an item with no itunes:episodeType as a full episode', async () => {
      const episodes = await episodesOf(
        item('untyped', (xml) =>
          xml.replace(/<itunes:episodeType>.*<\/itunes:episodeType>/, '')
        )
      );

      expect(episodes.map((episode) => episode.episodeNumber)).toEqual([
        '1',
        '2'
      ]);
    });

    it('leaves an item with no itunes:episode unnumbered', async () => {
      const episodes = await episodesOf(
        item('unnumbered', (xml) =>
          xml.replace(/<itunes:episode>.*<\/itunes:episode>/, '')
        )
      );

      expect(episodes[1].episodeNumber).toBeUndefined();
    });

    it('takes an episode number that is not one, and tags without an address', async () => {
      const episodes = await episodesOf(
        item('odd', (xml) =>
          xml
            .replace(/<itunes:episode>.*<\/itunes:episode>/, '<itunes:episode>S01E02</itunes:episode>')
            .replace(
              '</item>',
              `<podcast:transcript type="application/json"/>
              <podcast:transcript url="https://show.example/odd.vtt" type="text/vtt"/>
              <itunes:image/><itunes:image href="https://show.example/odd.jpg"/></item>`
            )
        ),
        item('bare', (xml) => xml.replace('</item>', '<podcast:transcript/></item>'))
      );

      expect(
        episodes
          .slice(1)
          .map(({ episodeImage, episodeNumber, transcriptUrl }) => [
            episodeNumber,
            transcriptUrl,
            episodeImage
          ])
      ).toEqual([
        [undefined, 'https://show.example/odd.vtt', 'https://show.example/odd.jpg'],
        ['2', undefined, undefined]
      ]);
    });

    it('takes captions over HTML and plain text, and those in the order the feed lists them', async () => {
      const listed = (...types: Array<string>) =>
        item(types.join(), (xml) =>
          xml.replace(
            '</item>',
            `${types.map((type) => `<podcast:transcript url="https://show.example/t" type="${type}"/>`).join('')}</item>`
          )
        );
      const episodes = await episodesOf(
        listed('text/plain', 'text/html', 'application/x-subrip'),
        listed('text/html', 'application/srt', 'text/vtt'),
        listed('text/plain', 'text/html'),
        listed('text/html', 'text/plain')
      );
      expect(episodes.slice(1).map(({ transcriptType }) => transcriptType)).toEqual([
        'application/x-subrip',
        'text/vtt',
        'text/plain',
        'text/html'
      ]);
    });

    it("takes a transcript in the show's language, whatever its type", async () => {
      const listed = (...transcripts: Array<[name: string, type: string, language?: string]>) =>
        item(transcripts.join(), (xml) =>
          xml.replace(
            '</item>',
            `${transcripts
              .map(
                ([name, type, language]) =>
                  `<podcast:transcript url="https://show.example/${name}" type="${type}"${language ? ` language="${language}"` : ''}/>`
              )
              .join('')}</item>`
          )
        );
      const items = [
        listed(['en', 'text/html', 'en'], ['es', 'application/x-subrip', 'es']),
        listed(['unnamed', 'text/plain'], ['es', 'text/vtt', 'es']),
        listed(['es', 'text/vtt', 'es'], ['en', 'text/html', 'en-GB']),
        listed(['fr', 'text/plain', 'fr'], ['es', 'text/vtt', 'es'], ['fr-vtt', 'text/vtt', 'fr-FR']),
        listed(['en-json', 'application/json', 'en'], ['bare', 'text/plain'])
      ];
      const picked = async (...xml: Array<string>) =>
        (await episodesOf(...xml))
          .slice(1)
          .map(({ transcriptUrl }) => transcriptUrl?.split('/').pop());
      expect(await picked('<language>en-us</language>', ...items)).toEqual([
        'en',
        'unnamed',
        'en',
        'fr-vtt',
        'en-json'
      ]);
      // A feed that names no language: the first listed decides.
      expect(await picked(...items)).toEqual(['en', 'unnamed', 'es', 'fr-vtt', 'en-json']);
    });

    it('knows a bonus and a trailer however their type is capitalized', async () => {
      const typed = (type: string) =>
        item(type, (xml) => xml.replace('>full<', `>${type}<`));
      const episodes = await episodesOf(typed('Bonus'), typed('Trailer'));

      expect(episodes.map(({ episodeNumber }) => episodeNumber)).toEqual(['1', 'Bonus']);
    });

    it('falls back to itunes:summary when an item has no description', async () => {
      const episodes = await episodesOf(
        item('summary-only', (xml) =>
          xml.replace(
            /<description>.*<\/description>/,
            '<itunes:summary>Summary notes</itunes:summary>'
          )
        )
      );

      expect(episodes[1].description).toBe('Summary notes');
      expect(episodes[1].content).toBe('Summary notes');
    });

    it("describes an episode in its notes' words, without the addresses of links and images", async () => {
      const episodes = await episodesOf(
        item('links', (xml) =>
          xml.replace(
            'Notes',
            '<![CDATA[<img src="https://show.example/a.png">Una from <a href="https://css.example/">The CSS Podcast</a> &amp; Chuck.]]>'
          )
        )
      );

      expect(episodes[1].description).toBe('Una from The CSS Podcast & Chuck.');
    });

    it('describes an episode by its summary when its description is only an image', async () => {
      const image = '<a href="https://a.example"><img alt="Listen" src="https://a.example/q.png"></a>';
      const episodes = await episodesOf(
        item('image', (xml) =>
          xml.replace(
            '<description>Notes</description>',
            `<description><![CDATA[${image}]]></description><itunes:summary>Summary notes</itunes:summary>`
          )
        )
      );

      expect(episodes[1].description).toBe('Summary notes');
      expect(episodes[1].content).toContain('q.png');
    });

    it('keeps an item whose pubDate does not parse', async () => {
      const episodes = await episodesOf(
        item('undated', (xml) =>
          xml.replace(
            /<pubDate>.*<\/pubDate>/,
            '<pubDate>sometime last week</pubDate>'
          )
        )
      );

      expect(
        episodes.map((episode) => [episode.id, episode.published])
      ).toEqual([
        ['ep-1', Date.parse('Mon, 01 Jan 2024 00:00:00 GMT')],
        ['undated', 0]
      ]);
      expect(episodes.map((episode) => episode.undated)).toEqual([
        undefined,
        true
      ]);
    });

    it('dates an item without a pubDate at the build, marked undated', async () => {
      const before = Date.now();
      const episodes = await episodesOf(
        item('no-date', (xml) => xml.replace(/<pubDate>.*<\/pubDate>/, ''))
      );

      expect(episodes[1].published).toBeGreaterThanOrEqual(before);
      expect(episodes[1].published).toBeLessThanOrEqual(Date.now());
      expect(episodes[1].undated).toBe(true);
    });

    it('keeps an item dated at the epoch dated', async () => {
      const episodes = await episodesOf(
        item('epoch', (xml) =>
          xml.replace(
            /<pubDate>.*<\/pubDate>/,
            '<pubDate>Thu, 01 Jan 1970 00:00:00 GMT</pubDate>'
          )
        )
      );

      expect(episodes[1].published).toBe(0);
      expect(episodes[1].undated).toBeUndefined();
    });

    it('decodes character references in titles before slugging them', async () => {
      const episodes = await episodesOf(
        item('refs', (xml) =>
          xml.replace(
            /<title>.*<\/title>/,
            '<title>Emoji &#x1F600; and it&#8217;s &amp; more</title>'
          )
        )
      );

      expect(episodes[1].title).toBe('Emoji \u{1F600} and it’s & more');
      expect(episodes[1].episodeSlug).toBe('emoji-\u{1F600}-and-its-more');
    });
  });

  it('gives an episode titled "Collections" that address, unless the site has collections', async () => {
    fetchMock.mockImplementation(
      async () => new Response(FEED.replace('First Episode', 'Collections'))
    );
    const slugFor = async (collections?: StarpodConfig['collections']) => {
      const { getAllEpisodes } = await loadRss();
      const [episode] = await getAllEpisodes({ ...config, collections });
      return episode!.episodeSlug;
    };
    expect(await slugFor()).toBe('collections');
    expect(await slugFor([])).toBe('collections');
    expect(await slugFor([{ slug: 'all', title: 'All', match: ['show'] }])).toBe('collections-1');
  });
});
