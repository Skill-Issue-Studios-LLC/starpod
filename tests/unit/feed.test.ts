import { describe, expect, it } from 'vitest';

import { parseFeed } from 'starpod/src/lib/feed';

const feed = (items: string, doctype = '') =>
  `<?xml version="1.0"?>${doctype}<rss><channel><title>Show</title>${items}</channel></rss>`;

describe('parseFeed', () => {
  it('decodes each character reference once', () => {
    const [item] = parseFeed(
      feed('<item><title>A &amp;lt;b&amp;gt; &#8217; &#x1F600; &rsquo;</title></item>')
    ).items;

    expect(item.title).toBe('A &lt;b&gt; ’ 😀 ’');
  });

  it('leaves CDATA as written', () => {
    const [item] = parseFeed(feed('<item><title><![CDATA[Raw &lt; stays]]></title></item>')).items;

    expect(item.title).toBe('Raw &lt; stays');
  });

  it('reads show notes of any length', () => {
    const notes = '&lt;p&gt;Rock &amp; roll&lt;/p&gt;'.repeat(50_000);
    const [item] = parseFeed(feed(`<item><description>${notes}</description></item>`)).items;

    expect(item.description).toBe('<p>Rock & roll</p>'.repeat(50_000));
  });

  it('decodes attributes, so enclosure URLs keep their query', () => {
    const [item] = parseFeed(
      feed('<item><enclosure url="https://x.test/a.mp3?a=1&amp;b=2" type="audio/mpeg"/></item>')
    ).items;

    expect(item.enclosures).toEqual([{ url: 'https://x.test/a.mp3?a=1&b=2', type: 'audio/mpeg' }]);
  });

  it("doesn't expand a feed's own nested entities without limit", () => {
    const doctype =
      '<!DOCTYPE rss [<!ENTITY a "aaaaaaaaaa"><!ENTITY b "&a;&a;&a;&a;&a;&a;&a;&a;&a;&a;"><!ENTITY c "&b;&b;&b;&b;&b;&b;&b;&b;&b;&b;">]>';
    const bomb = '&c;'.repeat(200);

    let title = '';
    try {
      title = parseFeed(feed(`<item><title>${bomb}</title></item>`, doctype)).items[0].title;
    } catch {
      // Refusing the feed is as good as not expanding it.
    }

    expect(title.length).toBeLessThan(20_000);
  });

  it('refuses a page that is not a feed', () => {
    expect(() => parseFeed('<html><body>Bad gateway</body></html>')).toThrow(/no RSS/);
  });

  it('takes a feed with no episodes', () => {
    expect(parseFeed(feed('')).items).toEqual([]);
  });

  it("prefers a Media RSS group's title and description", () => {
    const [item] = parseFeed(
      feed(
        '<item><title>Plain</title><description>Plain notes</description><media:group><media:title>Group</media:title><media:description>Group notes</media:description></media:group></item>'
      )
    ).items;

    expect([item.title, item.description]).toEqual(['Group', 'Group notes']);
  });

  it('falls back to the description when the summary is empty', () => {
    const [item] = parseFeed(
      feed('<item><summary type="text"></summary><description>Full notes</description></item>')
    ).items;

    expect(item.description).toBe('Full notes');
  });

  it.each(['', '<description></description>', '<description/>'])(
    'takes a plain summary when the description is missing or empty: "%s"',
    (description) => {
      const [item] = parseFeed(
        feed(`<item>${description}<summary>Notes</summary></item>`)
      ).items;

      expect(item.description).toBe('Notes');
    }
  );

  it("keeps the item's title when the group's is empty", () => {
    const [item] = parseFeed(
      feed('<item><title>Plain</title><media:group><media:title></media:title></media:group></item>')
    ).items;

    expect(item.title).toBe('Plain');
  });

  it('has no description from an empty or attribute-only summary', () => {
    const items = parseFeed(
      feed('<item><summary type="text"/></item><item><summary></summary></item>')
    ).items;

    expect(items.map((item) => item.description)).toEqual([undefined, undefined]);
  });

  it('keeps show notes as text when they read as a number', () => {
    const [item] = parseFeed(
      feed('<item><content:encoded>&#49;</content:encoded><itunes:episode>7</itunes:episode></item>')
    ).items;

    expect([item.content_encoded, item.itunes_episode]).toEqual(['1', 7]);
  });

  it.each(['007', '1234567890123456789012', '1e5', '<![CDATA[007]]>'])(
    'keeps the guid %s as the feed writes it',
    (guid) => {
      const [item] = parseFeed(
        feed(`<item><guid isPermaLink="false">\n ${guid} </guid></item>`)
      ).items;

      expect(item.guid).toBe(guid.replace(/<!\[CDATA\[|\]\]>/g, ''));
    }
  );

  it('has no guid when the tag is absent or empty', () => {
    const items = parseFeed(
      feed('<item><guid isPermaLink="false"/></item><item><guid> </guid></item><item/>')
    ).items;

    expect(items.map((item) => item.guid)).toEqual([undefined, undefined, undefined]);
  });
});

describe("an item's text", () => {
  const itemOf = (fields: string) => parseFeed(feed(`<item>${fields}</item>`)).items[0];

  it('is the same with attributes on its element as without', () => {
    const fields = (attribute: string) =>
      [
        ['title', 'Tea'],
        ['description', 'Notes'],
        ['pubDate', 'Mon, 01 Jan 2024 00:00:00 GMT'],
        ['content:encoded', 'Longer notes'],
        ['itunes:summary', 'Summary'],
        ['itunes:duration', '61'],
        ['itunes:episode', '7'],
        ['itunes:episodeType', 'bonus']
      ]
        .map(([tag, text]) => `<${tag}${attribute}>${text}</${tag}>`)
        .join('');
    const plain = itemOf(fields(''));

    expect([plain.published, plain.itunes_episode]).toEqual([1704067200000, 7]);
    expect(itemOf(fields(' xml:lang="en"'))).toEqual(plain);
  });

  it('is empty or absent in an element with only attributes', () => {
    const item = itemOf('<title xml:lang="en"/><itunes:episode xml:lang="en"/><pubDate xml:lang="en"/>');

    expect([item.title, item.itunes_episode, item.published]).toEqual(['Episode', undefined, undefined]);
  });

  it('keeps episode 0', () => {
    expect(itemOf('<itunes:episode>0</itunes:episode>').itunes_episode).toBe(0);
  });

  it('keeps a title that reads as a number as the feed writes it', () => {
    expect(itemOf('<title>3.10</title>').title).toBe('3.10');
    expect(
      itemOf('<media:group><media:title>3.10</media:title></media:group>').title
    ).toBe('3.10');
  });

  it.each(['S01E02', '0x1F', '1e3', '1.5', '-1', '9'.repeat(400)])(
    'has no number from the episode field %s',
    (field) => {
      expect(itemOf(`<itunes:episode>${field}</itunes:episode>`).itunes_episode).toBeUndefined();
    }
  );

  it.each([' 007 ', '7'.padStart(20, '0')])('reads the padded episode number "%s"', (field) => {
    expect(itemOf(`<itunes:episode>${field}</itunes:episode>`).itunes_episode).toBe(7);
  });

  it('gives the episode type in lower case', () => {
    expect(itemOf('<itunes:episodeType>Trailer</itunes:episodeType>').itunes_episodeType).toBe(
      'trailer'
    );
  });
});

describe('the show', () => {
  const show = (tags: string) => parseFeed(`<rss><channel>${tags}<item/></channel></rss>`);

  it('has its title and description as text, whatever they look like', () => {
    expect(show('<title>1865</title>').title).toBe('1865');
    const { description, title } = show(
      '<title xml:lang="en">Tea</title><description xml:lang="en">About tea</description>'
    );
    expect([title, description]).toEqual(['Tea', 'About tea']);
  });

  it('has the summary as its description when it gives no other', () => {
    const summary = '<itunes:summary>In short</itunes:summary>';
    expect(show(summary).description).toBe('In short');
    expect(show(`<description/>${summary}`).description).toBe('In short');
    expect(show(`${summary}<description>About tea</description>`).description).toBe('About tea');
  });

  it('has its author and its own people', () => {
    const { author, people } = show(
      '<itunes:author>Tea Co</itunes:author><podcast:person role="Guest">Pat</podcast:person>'
    );
    expect(author).toBe('Tea Co');
    expect(people).toEqual([{ name: 'Pat', role: 'guest' }]);
  });

  it('has the language it is written in', () => {
    expect(show('<language>en-us</language>').language).toBe('en-us');
    expect(show('').language).toBeUndefined();
  });

  it('has its iTunes categories, a subcategory under its parent', () => {
    expect(
      show(
        '<itunes:category text="Technology"></itunes:category>' +
          '<itunes:category text="Society &amp; Culture">' +
          '<itunes:category text="Personal Journals"/></itunes:category>'
      ).categories
    ).toEqual(['Technology', 'Society & Culture', 'Society & Culture > Personal Journals']);
  });

  it('has no categories when the feed gives none', () => {
    expect(show('').categories).toEqual([]);
  });

  it('says whether it is RSS or Atom', () => {
    expect(show('').format).toBe('rss');
    expect(parseFeed('<feed><title>Tea</title></feed>').format).toBe('atom');
  });

  it('has the first artwork with an address', () => {
    const itunes = '<itunes:image href="https://x.test/a.jpg"/><itunes:image href="https://x.test/b.jpg"/>';
    expect(show(itunes).image).toBe('https://x.test/a.jpg');
    expect(show(`<image><url/></image>${itunes}`).image).toBe('https://x.test/a.jpg');
    expect(show(`<image><url>https://x.test/c.jpg</url></image>${itunes}`).image).toBe(
      'https://x.test/c.jpg'
    );
    expect(show('').image).toBe('');
  });
});

it('leaves out enclosures without an address', () => {
  const [item] = parseFeed(
    feed(
      '<item><enclosure/><media:thumbnail>https://x.test/a.jpg</media:thumbnail><media:content url="https://x.test/a.mp3"/></item>'
    )
  ).items;

  expect(item.enclosures).toEqual([{ url: 'https://x.test/a.mp3' }]);
});

describe("an item's video", () => {
  const videoOf = (enclosures: string) =>
    parseFeed(feed(`<item>${enclosures}</item>`)).items[0].video;

  it('is an HLS alternate enclosure, its URL decoded', () => {
    expect(
      videoOf(
        '<podcast:alternateEnclosure type="application/x-mpegURL" length="0"><podcast:source uri="https://x.test/a.m3u8?x=1&amp;y=2"></podcast:source></podcast:alternateEnclosure>'
      )
    ).toEqual({ src: 'https://x.test/a.m3u8?x=1&y=2', type: 'application/x-mpegURL' });
  });

  it('reads single-quoted attributes, and each reference once', () => {
    expect(
      videoOf(
        "<podcast:alternateEnclosure type='video/mp4'><podcast:source uri='https://x.test/q.mp4?a=1&#38;b=&amp;lt;2'/></podcast:alternateEnclosure>"
      )?.src
    ).toBe('https://x.test/q.mp4?a=1&b=&lt;2');
  });

  it('is the first alternate that is video, or none', () => {
    const audio =
      '<podcast:alternateEnclosure type="audio/opus"><podcast:source uri="https://x.test/c.opus"/></podcast:alternateEnclosure>';

    expect(
      videoOf(
        `${audio}<podcast:alternateEnclosure type="application/vnd.apple.mpegurl"><podcast:source uri="https://x.test/c.m3u8"/></podcast:alternateEnclosure>`
      )?.src
    ).toBe('https://x.test/c.m3u8');
    expect(videoOf(audio)).toBeUndefined();
  });
});

describe("an item's people", () => {
  const { items } = parseFeed(
    feed(`<podcast:person role="Host">Show Host</podcast:person>
<item><podcast:person role="Host" img="https://x.test/r.jpg?a=1&amp;b=2" href="https://r.test/">Ada Lovelace</podcast:person>
<podcast:person role='Guest' href="https://g.test/"><![CDATA[Guest & Co]]></podcast:person>
<podcast:person>1984</podcast:person>
<podcast:person role="guest"> </podcast:person></item>
<item><title>Nobody</title></item>`)
  );

  it('are its tags that name someone: name, role, photo and link', () => {
    expect(items[0].people).toEqual([
      { name: 'Ada Lovelace', role: 'host', img: 'https://x.test/r.jpg?a=1&b=2', href: 'https://r.test/' },
      { name: 'Guest & Co', role: 'guest', img: undefined, href: 'https://g.test/' },
      { name: '1984', role: 'host', img: undefined, href: undefined }
    ]);
  });

  it("are not the channel's own", () => {
    expect(items[1].people).toBeUndefined();
  });
});

describe("an item's chapters", () => {
  const chaptersOf = (body: string) => parseFeed(feed(`<item>${body}</item>`)).items[0].chapters;

  it('are the file it links to and its Podlove chapters', () => {
    expect(
      chaptersOf(
        `<podcast:chapters url="https://example.com/c.json?a=1&amp;b=2" type="application/json+chapters"/>
        <psc:chapters><psc:chapter start="0" title="Zero"/><psc:chapter start="01:30.500" title="A &amp; B" href="https://example.com"/><psc:chapter start="1:00:00" title="Hour"/><psc:chapter start="soon" title="Bad"/><psc:chapter start="5"/></psc:chapters>`
      )
    ).toEqual({
      url: 'https://example.com/c.json?a=1&b=2',
      inline: [
        { start: 0, title: 'Zero' },
        { start: 90.5, title: 'A & B', url: 'https://example.com' },
        { start: 3600, title: 'Hour' }
      ]
    });
  });

  it('are none without either, or from empty tags', () => {
    expect(chaptersOf('<title>One</title>')).toBeUndefined();
    expect(chaptersOf('<podcast:chapters/><psc:chapters></psc:chapters>')).toBeUndefined();
  });

  it('are read past those written in a way nothing can use', () => {
    expect(
      chaptersOf(
        `<podcast:chapters><url>5</url></podcast:chapters><podcast:chapters url=" https://example.com/c.json "/>
        <psc:chapters><psc:chapter start="0"><title>7</title><title>8</title></psc:chapter><psc:chapter title="Two starts"><start>1</start><start>2</start></psc:chapter><psc:chapter start="60" title="Kept"/></psc:chapters>`
      )
    ).toEqual({ url: 'https://example.com/c.json', inline: [{ start: 60, title: 'Kept' }] });
  });
});
