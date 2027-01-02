import { afterEach, describe, expect, test, vi } from 'vitest';

import {
  findNotesChapters,
  getEpisodeChapters,
  parseJsonChapters
} from 'starpod/src/lib/chapters';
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
    ['plain text', '00:00 One\n10:00 Two\n40:00 Three'],
    ['a colon after the time', list('00:00: One', '10:00: Two', '40:00: Three')]
  ])('finds them in %s', (_, notes) => {
    expect(titles(notes)).toEqual(['One', 'Two', 'Three']);
  });

  test.each([':', ' -', ' – |'])('finds none in times with only "%s" after them', (mark) => {
    const notes = ['00:00', '10:00', '40:00'].map((time) => time + mark).join('\n');
    expect(findNotesChapters(notes, HOUR)).toEqual({ chapters: [], notes });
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

  test.each([
    ['between styled words', '<p><strong>Hello there.</strong><br>', '<br><em>Follow us.</em></p>'],
    ['after styled words', '<p><strong>Hello there.</strong><br>', '<br>Follow us.</p>'],
    ['in plain text', 'Hello there.\n', '\nFollow us.']
  ])('keeps the words around a list apart %s', (_, before, after) => {
    const timed = ['00:00 One', '10:00 Two', '40:00 Three'];
    const { notes } = findNotesChapters(before + timed.join(before.includes('<') ? '<br>' : '\n') + after, HOUR);
    expect(notes).not.toContain('Two');
    expect(notes.replace(/<br>/g, '\n').replace(/<[^>]*>/g, '')).toBe('Hello there.\n\nFollow us.');
  });

  test.each([
    ['a link', '10:00 <a href="https://example.com/two">Two</a>'],
    ['an unquoted link', '10:00 <a href=https://example.com/two>Two</a>'],
    ['a link on its time', '<a href="https://video.example/?t=600">10:00</a> Two'],
    ['a bare address', '10:00 Two, www.example.com']
  ])('leaves a list with %s in the notes, which would lose it', (_, linked) => {
    const notes = `<h3>Chapters</h3>${list('00:00 One', linked, '40:00 Three')}`;
    const found = findNotesChapters(notes, HOUR);
    expect(found.chapters).toHaveLength(3);
    expect(found.notes).toBe(notes);
  });

  test('leaves a list that is all one link in the notes', () => {
    const all = (before: string) =>
      `${before}<a href="https://example.com">${list('00:00 One', '10:00 Two', '40:00 Three')}</a>`;
    expect(findNotesChapters(all('<p>Hello.</p>'), HOUR)).toMatchObject({
      chapters: { length: 3 },
      notes: all('<p>Hello.</p>')
    });
    // A link that closed before the list is no part of it.
    const before = '<p><a href="https://example.com">Hello</a>.</p>';
    const timed = list('00:00 One', '10:00 Two', '40:00 Three');
    expect(findNotesChapters(before + timed, HOUR).notes).toBe(before);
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
  expect(
    parseJsonChapters(
      '{"chapters":[{"startTime":{"toString":0},"title":"Bad"},{"startTime":[1],"title":"Bad"},{"startTime":"","title":"Bad"},{"startTime":1.5,"title":"Kept"}]}'
    )
  ).toEqual([{ start: 1.5, title: 'Kept' }]);
  expect(parseJsonChapters('<html>')).toBeNull();
  expect(parseJsonChapters('null')).toBeNull();
});

describe('getEpisodeChapters', () => {
  afterEach(() => vi.unstubAllGlobals());

  let count = 0;
  const episode = (chapters: Episode['chapters'], content = '') =>
    ({
      id: 'the-same-guid',
      episodeSlug: `chapters-${count++}`,
      chapters,
      content,
      duration: HOUR
    }) as Episode;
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

  test("prefers the feed's file, and leaves notes that say something else alone", async () => {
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
    expect(found.notes).toBe(inNotes);
  });

  test('takes a list out of the notes when the feed gives the same chapters', async () => {
    const same = ['Welcome', 'One', 'Two', 'Three'].map((title, i) => ({ start: i * 700, title }));
    const { chapters, notes } = await getEpisodeChapters(episode({ inline: same }, inNotes));
    expect(chapters).toEqual(same);
    expect(notes).toBe('');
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

  test('says why a chapters file was left out, once', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    answer(async () => new Response('', { status: 404 }));
    const dead = { url: 'https://example.com/dead.json' };
    await read({ ...episode(dead), title: 'Dead chapters' });
    await read({ ...episode(dead), title: 'Dead chapters' });
    answer(async () => new Response('<html>'));
    await read({ ...episode({ url: 'https://example.com/page.json' }), title: 'A web page' });
    answer(async () => Response.json({ chapters: [] }));
    await read(episode({ url: 'https://example.com/none.json' }));
    answer(async () => Response.json({ chapters: [{ startTime: 0, title: 'Ad', toc: false }] }));
    await read(episode({ url: 'https://example.com/hidden.json' }));
    answer(async () => Response.json({ chapters: [null, { startTime: 0 }] }));
    await read({ ...episode({ url: 'https://example.com/untitled.json' }), title: 'No titles' });
    answer(async () => Response.json({ chapters: [{ startTime: 0, title: 'All of it' }] }));
    await read(episode({ url: 'https://example.com/lone.json' }));
    answer(async () =>
      Response.json({
        chapters: [
          { startTime: 90_000, title: 'Late' },
          { startTime: 90_060, title: 'Later' }
        ]
      })
    );
    expect(
      await read({ ...episode({ url: 'https://example.com/late.json', inline }), title: 'Too late' })
    ).toEqual(['Podlove one', 'Podlove two']);
    await read(episode({ inline }));

    expect(warn.mock.calls.map(([message]) => message)).toEqual([
      expect.stringContaining(
        'Built "Dead chapters" without its chapters file: https://example.com/dead.json answered 404.'
      ),
      expect.stringContaining(
        'Built "A web page" without its chapters file: https://example.com/page.json has no JSON chapters with a start time and a title.'
      ),
      expect.stringContaining(
        'Built "No titles" without its chapters file: https://example.com/untitled.json has no JSON chapters with a start time and a title.'
      ),
      expect.stringContaining(
        'Built "Too late" without its chapters file: https://example.com/late.json has fewer than two chapters that start at different times within the episode.'
      )
    ]);
    warn.mockRestore();
  });

  test('falls back past a file that is no chapters file', async () => {
    for (const [i, body] of [
      '{"chapters":[{"startTime":{"toString":0},"title":"Bad"}]}',
      '{"chapters":[null,{"startTime":0}]}'
    ].entries()) {
      answer(async () => new Response(body));
      expect(
        await read(episode({ url: `https://example.com/bad-${i}.json`, inline }, inNotes))
      ).toEqual(['Podlove one', 'Podlove two']);
    }
  });

  test.each([
    ['says its size', { 'content-length': '90000000' }, 0],
    ['does not say its size', {}, 21]
  ])('stops reading a file far too large to be one, which %s', async (_, headers, most) => {
    let sent = 0;
    const cancel = vi.fn();
    const body = new ReadableStream(
      {
        pull(controller) {
          sent += 1;
          controller.enqueue(new Uint8Array(1_000_000));
          if (sent === 30) {
            controller.close();
          }
        },
        cancel
      },
      { highWaterMark: 0 }
    );
    answer(async () => new Response(body, { headers }));
    const audio = episode({ url: `https://example.com/audio-${most}.mp3` }, inNotes);
    expect(await read(audio)).toEqual(['One', 'Two', 'Three']);
    expect(sent).toBeLessThanOrEqual(most + 1);
    expect(cancel).toHaveBeenCalledTimes(most ? 1 : 0);
  });

  test('a single chapter is no list', async () => {
    expect(await read(episode({ inline: inline.slice(0, 1) }))).toEqual([]);
  });
});

test('chapterClips leaves out a chapter that is over within its second', () => {
  const clips = (starts: Array<number>, duration: number) =>
    chapterClips(
      starts.map((start) => ({ start, title: `At ${start}` })),
      duration,
      'https://example.com/episode'
    ).map(({ endOffset, name, startOffset }) => [name, startOffset, endOffset]);
  expect(clips([0, 75.1, 75.5], 300)).toEqual([
    ['At 0', 0, 75],
    ['At 75.5', 75, 300]
  ]);
  expect(clips([0, 0.5, 299.2], 299.9)).toEqual([['At 0.5', 0, 299]]);
  expect(clips([0, 60], 0)).toEqual([
    ['At 0', 0, 60],
    ['At 60', 60, undefined]
  ]);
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
