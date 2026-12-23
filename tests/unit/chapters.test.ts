import { afterEach, describe, expect, test, vi } from 'vitest';

import {
  findNotesChapters,
  getEpisodeChapters,
  parseJsonChapters
} from 'starpod/src/lib/chapters';
import { extractChaptersByGuid } from 'starpod/src/lib/feed-media';
import type { Episode } from 'starpod/src/lib/rss';
import { chapterClips } from 'starpod/src/lib/seo';

const HOUR = 3600;
const titles = (notes: string, duration = HOUR) =>
  findNotesChapters(notes, duration).chapters.map(({ title }) => title);
const list = (...lines: Array<string>) =>
  `<ul>${lines.map((line) => `<li>${line}</li>`).join('')}</ul>`;

describe('findNotesChapters', () => {
  test('reads each way notes write a chapter line', () => {
    const { chapters } = findNotesChapters(
      list(
        '00:00:00 Intro',
        '(01:18) - Rating &amp; review',
        '<strong>[10:00]</strong> &ndash; What&rsquo;s next?',
        '20:00 - 30:00 A range',
        '1:01:00 | Past the hour.'
      ),
      2 * HOUR
    );
    expect(chapters).toEqual([
      { start: 0, title: 'Intro' },
      { start: 78, title: 'Rating & review' },
      { start: 600, title: 'What’s next?' },
      { start: 1200, title: 'A range' },
      { start: 3660, title: 'Past the hour' }
    ]);
  });

  test.each([
    ['a list', list('00:00 One', '10:00 Two', '40:00 Three')],
    ['line breaks', '<p>00:00 One<br>10:00 Two<br />40:00 Three</p>'],
    ['paragraphs', '<p>00:00 One</p>\n<p>10:00 Two</p>\n<p>40:00 Three</p>'],
    ['plain text', '00:00 One\n10:00 Two\n40:00 Three']
  ])('finds them in %s', (_, notes) => {
    expect(titles(notes)).toEqual(['One', 'Two', 'Three']);
  });

  test.each([
    ['fewer than three', list('00:00 One', '40:00 Two')],
    [
      'quotes',
      list('00:20 “So quiet.” ~ Ada', '10:00 "Is it?"', '40:00 “It is.” ~ Grace')
    ],
    ['times out of order', list('00:00 One', '40:00 Two', '10:00 Three', '50:00 Four')],
    ['a list that starts late', list('16:46 One', '20:00 Two', '40:00 Three')],
    ['a list of the first few minutes', list('00:00 One', '01:00 Two', '02:00 Three')],
    ['a time past the end', list('00:00 One', '10:00 Two', '1:10:00 Three')],
    ['sentences', list('00:00 One', '10:00 Two', `40:00 ${'word '.repeat(30)}`)],
    ['times of day', list('1:00 pm Doors', '2:00 pm Talks', '35:00 pm Drinks')],
    ['timestamps in prose', '<p>At 00:00 we begin, at 10:00 we go on, at 40:00 we end.</p>'],
    ['lines with other lines between', list('00:00 One', 'Aside', '10:00 Two', 'Aside', '40:00 Three')],
    [
      'two lists that could each be it',
      `${list('00:00 A', '10:00 B', '40:00 C')}<p>Also</p>${list('00:00 D', '10:00 E', '40:00 F')}`
    ],
    [
      'a list that starts in one element and ends in another',
      '<p>00:00 One</p><ul><li>10:00 Two</li><li>40:00 Three</li></ul>'
    ]
  ])('leaves %s as notes', (_, notes) => {
    expect(findNotesChapters(notes, HOUR)).toEqual({ chapters: [], notes });
  });

  test('needs the length of the episode to be sure', () => {
    expect(titles(list('00:00 One', '10:00 Two', '40:00 Three'), 0)).toEqual([]);
  });

  test('takes the list and the labels over it out of the notes', () => {
    const { notes } = findNotesChapters(
      `<p>About the show.</p><p>In this episode:</p><h3>Chapters</h3>\n${list('00:00 One', '10:00 Two', '40:00 Three')}<p><b>Quotes</b></p><p>[10:20] “Hm.”</p>`,
      HOUR
    );
    expect(notes).toBe(
      '<p>About the show.</p><p><b>Quotes</b></p><p>[10:20] “Hm.”</p>'
    );
  });

  const timed = list('00:00 One', '10:00 Two', '40:00 Three');

  test.each([
    ['a sponsor', '<p>Thanks to Acme for sponsoring</p>'],
    ['a guest', '<p>Guest: Ada Lovelace</p>'],
    ['a bare address', '<p>https://example.com/ada</p>'],
    ['a link', '<p><a href="https://example.com">Join our newsletter</a></p>'],
    ['a linked heading', '<h3><a href="https://example.com">Sponsored by Acme</a></h3>'],
    ['a link before a colon', '<p>Watch on <a href="https://example.com">video</a>:</p>'],
    ['a link over a label', '<p><a href="https://example.com">Our sponsor</a>:</p><h3>Chapters</h3>', '<p><a href="https://example.com">Our sponsor</a>:</p>']
  ])('keeps %s written just over the list', (_, over, kept = over) => {
    const { chapters, notes } = findNotesChapters(`<p>Hello.</p>${over}${timed}`, HOUR);
    expect(chapters).toHaveLength(3);
    expect(notes).toBe(`<p>Hello.</p>${kept}`);
  });

  test.each([
    ['a heading', '<h3>What we got into</h3>'],
    ['words ending in a colon', '<p><strong>What we got into:</strong></p>'],
    ['a known label', '<p><b>Key Takeaways</b></p>'],
    ['a known label with a mark', '<p>⏱️ TIMESTAMPS</p>']
  ])('takes out %s just over the list', (_, over) => {
    expect(findNotesChapters(`<p>Hello.</p>${over}${timed}`, HOUR).notes).toBe('<p>Hello.</p>');
  });

  test('keeps the words around a list in the same paragraph apart', () => {
    const { notes } = findNotesChapters(
      '<p>Hello there.<br><br>00:00 One<br>10:00 Two<br>40:00 Three<br>Follow us.</p>',
      HOUR
    );
    expect(notes).toBe('<p>Hello there.<br><br>Follow us.</p>');
  });

  test("keeps a line's link, but not one that only links its time", () => {
    const { chapters } = findNotesChapters(
      list(
        '<a href="https://video.example/?t=0">00:00</a> One',
        '10:00 <a href="https://example.com/?a=1&amp;b=2">Two</a>',
        '40:00 <a href="javascript:alert(1)">Three</a>'
      ),
      HOUR
    );
    expect(chapters.map(({ url }) => url)).toEqual([
      undefined,
      'https://example.com/?a=1&b=2',
      undefined
    ]);
  });
});

describe('extractChaptersByGuid', () => {
  const feed = (body: string) =>
    `<rss><channel><item><guid>one</guid>${body}</item><item><guid>none</guid></item></channel></rss>`;

  test('reads the chapters file and Podlove chapters', () => {
    const found = extractChaptersByGuid(
      feed(
        `<podcast:chapters url="https://example.com/c.json?a=1&amp;b=2" type="application/json+chapters"/>
        <psc:chapters><psc:chapter start="0" title="Zero"/><psc:chapter start="01:30.500" title="A &amp; B" href="https://example.com"/><psc:chapter start="1:00:00" title="Hour"/><psc:chapter start="soon" title="Bad"/></psc:chapters>`
      )
    );
    expect(found.get('one')).toEqual({
      url: 'https://example.com/c.json?a=1&b=2',
      inline: [
        { start: 0, title: 'Zero' },
        { start: 90.5, title: 'A & B', url: 'https://example.com' },
        { start: 3600, title: 'Hour' }
      ]
    });
    expect(found.has('none')).toBe(false);
  });
});

test('parseJsonChapters leaves out hidden and unusable chapters', () => {
  expect(
    parseJsonChapters(
      JSON.stringify({
        chapters: [
          { startTime: 0, title: 'Zero' },
          { startTime: 5, title: 'Ad', toc: false },
          { startTime: 9 },
          null,
          { startTime: '60', title: 'Minute', url: 'https://example.com' }
        ]
      })
    )
  ).toEqual([
    { start: 0, title: 'Zero' },
    { start: 60, title: 'Minute', url: 'https://example.com' }
  ]);
  expect(parseJsonChapters('<html>')).toEqual([]);
  expect(parseJsonChapters('null')).toEqual([]);
});

describe('getEpisodeChapters', () => {
  afterEach(() => vi.unstubAllGlobals());

  let count = 0;
  const episode = (chapters: Episode['chapters'], content = '') =>
    ({ id: `chapters-${count++}`, chapters, content, duration: HOUR }) as Episode;
  const inNotes = list('00:00 One', '10:00 Two', '40:00 Three');
  const inline = [
    { start: 0, title: 'Podlove one' },
    { start: 60, title: 'Podlove two' }
  ];
  const answer = (respond: () => Promise<Response>) => {
    const fetch = vi.fn(respond);
    vi.stubGlobal('fetch', fetch);
    return fetch;
  };
  const read = async (item: Episode) =>
    (await getEpisodeChapters(item)).chapters.map(({ title }) => title);

  test("prefers the feed's file, and still lifts the list out of the notes", async () => {
    answer(async () =>
      Response.json({
        chapters: [
          { startTime: 60, title: 'Second' },
          { startTime: 0, title: 'First' },
          { startTime: 2 * HOUR, title: 'Past the end' }
        ]
      })
    );
    const found = await getEpisodeChapters(
      episode({ url: 'https://example.com/a.json', inline }, inNotes)
    );
    expect(found.chapters.map(({ title }) => title)).toEqual(['First', 'Second']);
    expect(found.notes).toBe('');
  });

  test('falls back to Podlove, then the notes, when the file is dead', async () => {
    const fetch = answer(() => Promise.reject(new TypeError('fetch failed')));
    expect(
      await read(episode({ url: 'https://example.com/b.json', inline }, inNotes))
    ).toEqual(['Podlove one', 'Podlove two']);
    const plain = episode({ url: 'https://example.com/c.json' }, inNotes);
    expect(await read(plain)).toEqual(['One', 'Two', 'Three']);
    expect(await read(episode({ url: 'https://example.com/d.json' }))).toEqual([]);

    // Asked once: every page of the episode shares the answer.
    fetch.mockClear();
    await read(plain);
    expect(fetch).not.toHaveBeenCalled();
  });

  test('a single chapter is no list', async () => {
    expect(await read(episode({ inline: inline.slice(0, 1) }))).toEqual([]);
  });
});

test('chapterClips runs each chapter up to the next, linking to its moment', () => {
  expect(
    chapterClips(
      [
        { start: 0, title: 'One' },
        { start: 75.5, title: 'Two' }
      ],
      300,
      new URL('https://example.com/episode')
    )
  ).toEqual([
    { '@type': 'Clip', name: 'One', startOffset: 0, endOffset: 75, url: 'https://example.com/episode?t=0' },
    { '@type': 'Clip', name: 'Two', startOffset: 75, endOffset: 300, url: 'https://example.com/episode?t=75' }
  ]);
});
