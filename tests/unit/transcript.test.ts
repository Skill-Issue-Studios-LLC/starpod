import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  getRssTranscriptParagraphs,
  getRssTranscriptText,
  parseCues,
  prefetchTranscripts
} from 'starpod/src/lib/transcript';
import { getRssCues } from 'starpod/src/lib/cues';
import type { Episode } from 'starpod/src/lib/rss';

// Each test uses a unique transcript URL because the module caches parsed
// transcripts by URL — reusing a URL would return a previous test's cached
// result instead of re-fetching.
let urlCounter = 0;
function uniqueUrl() {
  urlCounter += 1;
  return `https://example.com/transcript-${urlCounter}.json`;
}

function makeEpisode(overrides: Partial<Episode> = {}): Episode {
  return {
    transcriptUrl: uniqueUrl(),
    transcriptType: 'application/json',
    ...overrides
  } as Episode;
}

function mockFetch(response: {
  ok?: boolean;
  body?: string;
  contentType?: string;
}) {
  const fetchMock = vi.fn(
    async () =>
      // Bytes, as a string would bring a content type of its own.
      new Response(new TextEncoder().encode(response.body), {
        status: response.ok === false ? 500 : 200,
        headers: response.contentType ? { 'content-type': response.contentType } : {}
      })
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('getRssTranscriptParagraphs', () => {
  it('returns null when the episode has no RSS transcript URL', async () => {
    const fetchMock = mockFetch({ body: '{}' });
    const episode = makeEpisode({ transcriptUrl: undefined });

    expect(await getRssTranscriptParagraphs(episode)).toBeNull();
    // No transcript URL means we should never hit the network.
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('parses JSON segments into paragraphs tagged with their start time', async () => {
    mockFetch({
      body: JSON.stringify({
        segments: [
          { start: 4.5, text: 'Hello there.' },
          { start: 8, text: 'Welcome to the show.' }
        ]
      })
    });

    const paragraphs = await getRssTranscriptParagraphs(makeEpisode());

    // Two short segments stay in a single paragraph, tagged with the first
    // segment's start time.
    expect(paragraphs).toEqual([
      { start: 4.5, text: 'Hello there. Welcome to the show.' }
    ]);
  });

  it('breaks into a new paragraph once a segment run gets long', async () => {
    const longText = 'word '.repeat(140).trim(); // ~700 chars, past the target
    mockFetch({
      body: JSON.stringify({
        segments: [
          { start: 0, text: longText },
          { start: 120, text: 'A second paragraph.' }
        ]
      })
    });

    const paragraphs = await getRssTranscriptParagraphs(makeEpisode());

    expect(paragraphs).toHaveLength(2);
    expect(paragraphs?.[0]).toEqual({ start: 0, text: longText });
    expect(paragraphs?.[1]).toEqual({ start: 120, text: 'A second paragraph.' });
  });

  it('falls back to the plain `text` field (no start times) when there are no segments', async () => {
    mockFetch({
      body: JSON.stringify({
        text: 'First paragraph.\n\nSecond paragraph.'
      })
    });

    const paragraphs = await getRssTranscriptParagraphs(makeEpisode());

    expect(paragraphs).toEqual([
      { text: 'First paragraph.' },
      { text: 'Second paragraph.' }
    ]);
  });

  it('parses WebVTT cues, preserving the start time so timestamps stay clickable', async () => {
    const vtt = [
      'WEBVTT',
      '',
      '1',
      '00:00:04.500 --> 00:00:08.000',
      'Hello there.',
      '',
      '2',
      '00:00:08.000 --> 00:00:12.000',
      'Welcome to the show.'
    ].join('\n');
    mockFetch({ body: vtt });

    const paragraphs = await getRssTranscriptParagraphs(
      makeEpisode({ transcriptType: 'text/vtt' })
    );

    // Short cues group into one paragraph tagged with the first cue's start.
    expect(paragraphs).toEqual([
      { start: 4.5, text: 'Hello there. Welcome to the show.' }
    ]);
  });

  it('decodes the character references in cue text exactly once', async () => {
    // WebVTT escapes &, < and > in cue text; the page escapes its text again
    // when it renders, so leaving them encoded showed "Web &amp; Whatnot".
    mockFetch({
      body: [
        'WEBVTT',
        '',
        '1',
        '00:00:01.000 --> 00:00:03.000',
        'Whiskey, Web &amp; Whatnot: &lt;b&gt; isn&#39;t &quot;bold&quot; &gt; 1',
        '',
        '2',
        '00:00:03.000 --> 00:00:05.000',
        'Written &amp;lt; once &#x26; done'
      ].join('\n')
    });
    const paragraphs = await getRssTranscriptParagraphs(
      makeEpisode({ transcriptType: 'text/vtt' })
    );
    expect(paragraphs).toEqual([
      {
        start: 1,
        text: 'Whiskey, Web & Whatnot: <b> isn\'t "bold" > 1 Written &lt; once & done'
      }
    ]);
  });

  it('parses SRT cues (comma milliseconds, HH:MM:SS) with start times', async () => {
    const longCue = 'word '.repeat(140).trim(); // forces a paragraph break
    const srt = [
      '1',
      '00:00:03,000 --> 00:00:30,000',
      longCue,
      '',
      '2',
      '01:02:03,000 --> 01:02:10,000',
      'Second cue.'
    ].join('\n');
    mockFetch({ body: srt });

    const paragraphs = await getRssTranscriptParagraphs(
      makeEpisode({ transcriptType: 'application/x-subrip' })
    );

    expect(paragraphs).toEqual([
      { start: 3, text: longCue },
      { start: 3723, text: 'Second cue.' } // 1h 2m 3s
    ]);
  });

  it('falls back to plain-text paragraphs when there are no cues', async () => {
    mockFetch({
      body: 'First paragraph.\n\nSecond paragraph.',
      contentType: 'text/plain'
    });

    const paragraphs = await getRssTranscriptParagraphs(
      makeEpisode({ transcriptType: 'text/plain' })
    );

    expect(paragraphs).toEqual([
      { text: 'First paragraph.' },
      { text: 'Second paragraph.' }
    ]);
  });

  it('reads an HTML transcript as its speakers, times and words, not its tags', async () => {
    const html = [
      '<!DOCTYPE html><html><head><title>Transcript</title><style>p{}</style></head><body>',
      '<cite>Ada:</cite>\n<time>00:12</time>\n<p>Hello <b>there</b> &amp; welcome.</p>',
      '<p>It is a new year.</p>',
      '<cite>Grace:</cite><time>1:00:41</time><p>Hi &lt;b&gt;.</p></body></html>'
    ].join('');
    mockFetch({ body: html });
    const episode = makeEpisode({ transcriptType: 'text/html' });
    expect(await getRssTranscriptParagraphs(episode)).toEqual([
      { start: 12, text: 'Ada: Hello there & welcome.' },
      { text: 'It is a new year.' },
      { start: 3641, text: 'Grace: Hi <b>.' }
    ]);
    expect((await getRssCues(episode))?.map(({ s, n, t }) => [s, n, t])).toEqual([
      [12, 'Ada', 'Hello there & welcome. It is a new year.'],
      [3641, 'Grace', 'Hi <b>.']
    ]);
  });

  /** An HTML transcript's paragraphs, and the start, name and text of its live lines. */
  async function readHtml(body: string, type: Partial<Episode> = { transcriptType: 'text/html' }) {
    mockFetch({ body, contentType: 'text/html' });
    const episode = makeEpisode(type);
    return {
      paragraphs: await getRssTranscriptParagraphs(episode),
      lines: (await getRssCues(episode))?.map(({ s, n, t }) => [s, n, t])
    };
  }

  it('reads captions and plain text that are labeled HTML', async () => {
    const unlabeled = { transcriptType: undefined };
    const vtt = '<!-- -->\nWEBVTT\n\n00:00:01.000 --> 00:00:02.000\n<v Ada>Hello.</v>';
    expect(await readHtml(vtt, unlabeled)).toEqual({
      paragraphs: [{ start: 1, text: 'Hello.' }],
      lines: [[1, 'Ada', 'Hello.']]
    });
    expect((await readHtml('Hello.\n\nIs 3 < 5?', unlabeled)).paragraphs).toEqual([
      { text: 'Hello.' },
      { text: 'Is 3 < 5?' }
    ]);
  });

  it('keeps what an HTML transcript says outside its paragraphs', async () => {
    const { paragraphs } = await readHtml(
      '<h1>Episode 4</h1><p>A transcript.</p><blockquote>Ada: Hello.</blockquote><div>Grace: Hi.</div><ul><li>Ada: Bye.</li><li>Grace: Bye.</li></ul>'
    );
    expect(paragraphs?.map(({ text }) => text)).toEqual([
      'Episode 4',
      'A transcript.',
      'Ada: Hello.',
      'Grace: Hi.',
      'Ada: Bye.',
      'Grace: Bye.'
    ]);
  });

  it('takes a speaker or time inside a paragraph, and a cited title as words', async () => {
    const { paragraphs } = await readHtml(
      [
        '<cite>Ada</cite><time>00:12</time><p>I read <cite>Dune</cite> <time>last May</time>.',
        '<cite>Grace:</cite><time>00:41</time><p>Hi.',
        '<p><time>100:05</time> Two hours!</p>'
      ].join('')
    );
    expect(paragraphs).toEqual([
      { start: 12, text: 'Ada: I read Dune last May.' },
      { start: 41, text: 'Grace: Hi.' },
      { start: 6005, text: 'Two hours!' }
    ]);
  });

  it('moves the live line through a long HTML speech, one phrase at a time', async () => {
    const sentence = `${'We build transistor.fm here '.repeat(3).trim()}.`;
    const { lines } = await readHtml(
      `<cite>Ada:</cite><time>0:10</time><p>${sentence} ${sentence}</p><p>${sentence} ${sentence}</p><cite>Grace:</cite><time>0:50</time><p>Hi.</p><time>0:52</time><p>Yes.</p>`
    );
    expect(lines).toEqual([
      [10, 'Ada', sentence],
      [20, 'Ada', sentence],
      [30, 'Ada', sentence],
      [40, 'Ada', sentence],
      [50, 'Grace', 'Hi. Yes.']
    ]);
  });

  it('puts a space between the cells of an HTML table, and a paragraph to a row', async () => {
    const { paragraphs } = await readHtml(
      '<table><tr><td>Ada</td><td>Hello there.</td></tr><tr><td>Grace</td><td>Hi.</td></tr></table>'
    );
    expect(paragraphs).toEqual([{ text: 'Ada Hello there.' }, { text: 'Grace Hi.' }]);
  });

  it('takes a web page that marks no speaker or time for no transcript', async () => {
    const { paragraphs, lines } = await readHtml(
      '<!doctype html><html><body><p>We use cookies.</p><time>January 1</time></body></html>'
    );
    expect(paragraphs).toBeNull();
    expect(lines).toBeUndefined();
  });

  it('reads a long HTML transcript that leaves its paragraphs open', async () => {
    const lines = Array.from({ length: 20_000 }, (_, i) => `<p>Line ${i}, and a little more.`);
    mockFetch({ body: `<cite>Ada:</cite>${lines.join('\n')}` });
    const start = performance.now();
    const paragraphs = await getRssTranscriptParagraphs(makeEpisode({ transcriptType: 'text/html' }));
    expect(performance.now() - start).toBeLessThan(2000);
    expect(paragraphs).toHaveLength(20_000);
    expect(paragraphs?.slice(0, 2)).toEqual([
      { text: 'Ada: Line 0, and a little more.' },
      { text: 'Line 1, and a little more.' }
    ]);
  });

  it('reads an HTML transcript without paragraphs or times', async () => {
    mockFetch({ body: '<div>Ada: Hello.<br><br>Grace: Hi.</div>' });
    const episode = makeEpisode({ transcriptType: 'text/html' });
    expect(await getRssTranscriptParagraphs(episode)).toEqual([
      { text: 'Ada: Hello.' },
      { text: 'Grace: Hi.' }
    ]);
    expect(await getRssCues(episode)).toBeNull();
  });

  it.each(['', '<!-- generated page -->\n<!-- v2 -->'])(
    'takes a web page sent in place of captions for no transcript (after %j)',
    async (before) => {
      mockFetch({ body: `${before}<!doctype html><html><body><h1>Sign in</h1></body></html>` });
      expect(
        await getRssTranscriptParagraphs(makeEpisode({ transcriptType: 'text/vtt' }))
      ).toBeNull();
    }
  );

  it('reads a transcript that starts with a comment, and none of its attributes', async () => {
    mockFetch({
      body: `<!-- by hand --><cite title="a > b">Ada:</cite><time title='c > d'>0:10</time><p data-note="e > f">Hello.</p>`
    });
    expect(
      await getRssTranscriptParagraphs(makeEpisode({ transcriptType: 'text/html' }))
    ).toEqual([{ text: 'Ada: Hello.', start: 10 }]);
  });

  it.each(['0:10', '0:00'])(
    'keeps what is said before the first time, when that is %s, in the live lines',
    async (first) => {
      mockFetch({
        body: `<p>Welcome everyone.</p><time>${first}</time><p>Hello.</p><time>0:20</time><p>Bye.</p>`
      });
      const cues = await getRssCues(makeEpisode({ transcriptType: 'text/html' }));
      expect(cues![0].s).toBe(0);
      expect(cues!.map(({ t }) => t).join(' ')).toBe('Welcome everyone. Hello. Bye.');
    }
  );

  it('uses the response content-type when the feed omits a transcript type', async () => {
    mockFetch({
      contentType: 'application/json; charset=utf-8',
      body: JSON.stringify({ segments: [{ start: 1, text: 'Detected as JSON.' }] })
    });

    const paragraphs = await getRssTranscriptParagraphs(
      makeEpisode({ transcriptType: undefined })
    );

    expect(paragraphs).toEqual([{ start: 1, text: 'Detected as JSON.' }]);
  });

  it('returns null when the transcript response is not ok', async () => {
    mockFetch({ ok: false, body: 'Not Found' });

    expect(await getRssTranscriptParagraphs(makeEpisode())).toBeNull();
  });

  it('returns null when the fetch throws', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockRejectedValue(new Error('network down'))
    );

    expect(await getRssTranscriptParagraphs(makeEpisode())).toBeNull();
  });

  it('returns null when the JSON transcript is malformed', async () => {
    mockFetch({ body: 'not json at all' });

    expect(await getRssTranscriptParagraphs(makeEpisode())).toBeNull();
  });

  it('returns null when a JSON transcript has neither segments nor text', async () => {
    mockFetch({ body: JSON.stringify({ word_count: 0 }) });

    expect(await getRssTranscriptParagraphs(makeEpisode())).toBeNull();
  });

  it('caches by URL so the same transcript is only fetched once', async () => {
    const fetchMock = mockFetch({
      body: JSON.stringify({ segments: [{ start: 0, text: 'Cached.' }] })
    });
    const episode = makeEpisode();

    const first = await getRssTranscriptParagraphs(episode);
    const second = await getRssTranscriptParagraphs(episode);

    expect(first).toEqual(second);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('getRssTranscriptText', () => {
  it('joins paragraphs with blank lines', async () => {
    mockFetch({
      body: JSON.stringify({
        text: 'First paragraph.\n\nSecond paragraph.'
      })
    });

    const text = await getRssTranscriptText(makeEpisode());

    expect(text).toBe('First paragraph.\n\nSecond paragraph.');
  });

  it('escapes decoded cue text, so the markdown carries no HTML', async () => {
    mockFetch({
      body: 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nUse &lt;img src=x onerror=alert(1)&gt; &amp; see',
      contentType: 'text/vtt'
    });

    expect(await getRssTranscriptText(makeEpisode({ transcriptType: 'text/vtt' }))).toBe(
      '[00:00:01] Use &lt;img src=x onerror=alert(1)&gt; &amp; see'
    );
  });

  it('returns null when there is no usable transcript', async () => {
    const episode = makeEpisode({ transcriptUrl: undefined });

    expect(await getRssTranscriptText(episode)).toBeNull();
  });
});

describe('shared transcript download', () => {
  it('reads the Podcast Namespace startTime/body fields', async () => {
    mockFetch({
      body: JSON.stringify({
        segments: [{ startTime: 1.5, body: 'Hello from the spec.', speaker: 'Alice' }]
      })
    });

    expect(await getRssTranscriptParagraphs(makeEpisode())).toEqual([
      { start: 1.5, text: 'Hello from the spec.' }
    ]);
  });

  it('downloads once for both the page transcript and the live lines', async () => {
    const fetchMock = mockFetch({
      body: JSON.stringify({ segments: [{ start: 0, text: 'Hi there.', speaker: 'Al' }] })
    });
    const episode = makeEpisode();

    await getRssTranscriptParagraphs(episode);
    expect(await getRssCues(episode)).toEqual([{ s: 0, t: 'Hi there.', v: 0, n: 'Al' }]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('treats a downloaded but unusable JSON body as no transcript', async () => {
    mockFetch({ body: 'null' });
    expect(await getRssTranscriptParagraphs(makeEpisode())).toBeNull();
  });

  it('retries a transcript whose download failed', async () => {
    const episode = makeEpisode();
    mockFetch({ ok: false });
    expect(await getRssTranscriptParagraphs(episode)).toBeNull();

    mockFetch({ body: JSON.stringify({ segments: [{ start: 2, text: 'Back again.' }] }) });
    expect(await getRssTranscriptParagraphs(episode)).toEqual([
      { start: 2, text: 'Back again.' }
    ]);
  });
});

describe('prefetchTranscripts', () => {
  function body(text: string) {
    return JSON.stringify({ segments: [{ start: 0, text }] });
  }

  // A fetch that answers only when the test releases it, recording how many
  // downloads are in flight at once.
  function gatedFetch() {
    const waiting: Array<() => void> = [];
    let inFlight = 0;
    let peak = 0;
    const fetchMock = vi.fn(async (url: string) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      await new Promise<void>((resolve) => waiting.push(resolve));
      inFlight -= 1;
      return new Response(body(url), { headers: { 'content-type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchMock);
    const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
    return {
      fetchMock,
      peak: () => peak,
      async releaseAll() {
        while (waiting.length) {
          waiting.splice(0).forEach((resolve) => resolve());
          await flush();
        }
      }
    };
  }

  it('downloads each transcript once, and pages then read it without fetching', async () => {
    vi.stubEnv('DEV', false);
    const fetchMock = mockFetch({ body: body('Prefetched.') });
    const episode = makeEpisode();

    prefetchTranscripts([episode, episode]);
    expect(await getRssTranscriptParagraphs(episode)).toEqual([
      { start: 0, text: 'Prefetched.' }
    ]);
    expect(await getRssCues(episode)).toEqual([{ s: 0, t: 'Prefetched.' }]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('keeps at most 8 downloads in flight, across every route that asks', async () => {
    vi.stubEnv('DEV', false);
    const gate = gatedFetch();
    const episodes = Array.from({ length: 20 }, () => makeEpisode());

    prefetchTranscripts(episodes.slice(0, 12));
    prefetchTranscripts(episodes);
    await gate.releaseAll();

    expect(gate.peak()).toBe(8);
    expect(gate.fetchMock).toHaveBeenCalledTimes(20);
    expect(new Set(gate.fetchMock.mock.calls.map(([url]) => url)).size).toBe(20);
  });

  it('does not remember a failed download, so the page retries it', async () => {
    vi.stubEnv('DEV', false);
    const episode = makeEpisode();
    mockFetch({ ok: false });
    prefetchTranscripts([episode]);
    await new Promise((resolve) => setTimeout(resolve, 0));

    const retry = mockFetch({ body: body('Second try.') });
    expect(await getRssTranscriptParagraphs(episode)).toEqual([
      { start: 0, text: 'Second try.' }
    ]);
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it('downloads nothing ahead in dev', () => {
    vi.stubEnv('DEV', true);
    const fetchMock = mockFetch({ body: body('Unused.') });
    prefetchTranscripts([makeEpisode()]);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('parseCues', () => {
  it('takes the speaker from a WebVTT voice span and drops every tag', () => {
    expect(
      parseCues(
        'WEBVTT\n\n00:00:02.500 --> 00:00:04.000\n<v.loud Jev>It&#39;s <i>87%</i> &amp; rising</v>'
      )
    ).toEqual([{ start: 2.5, text: "It's 87% & rising", speaker: 'Jev' }]);
  });

  it('decodes the voice name too', () => {
    expect(
      parseCues('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n<v Tom &amp; Jerry>Hi</v>')
    ).toEqual([{ start: 1, text: 'Hi', speaker: 'Tom & Jerry' }]);
  });

  it("strips only cue markup, keeping SRT's bare < and > as text", () => {
    expect(
      parseCues('1\n00:00:01,000 --> 00:00:02,000\nIf x < 5 and y > 3, then <i>stop</i>.')
    ).toEqual([{ start: 1, text: 'If x < 5 and y > 3, then stop.' }]);
    expect(
      parseCues('WEBVTT\n\n00:00:01.000 --> 00:00:03.000\nWord<00:00:01.500> by <c.yellow>word</c>')
    ).toEqual([{ start: 1, text: 'Word by word' }]);
    expect(
      parseCues('1\n00:00:01,000 --> 00:00:02,000\n<font color="yellow">Hello</font>, <font face="serif">you</font>')
    ).toEqual([{ start: 1, text: 'Hello, you' }]);
    expect(
      parseCues('1\n00:00:01,000 --> 00:00:02,000\n<I>Hello</I> <SPAN>there</SPAN><br>my<BR />friend')
    ).toEqual([{ start: 1, text: 'Hello there my friend' }]);
  });

  it('decodes each reference once', () => {
    expect(
      parseCues('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nShip it &amp; see &amp;lt;3')
    ).toEqual([{ start: 1, text: 'Ship it & see &lt;3' }]);
  });

  it('never turns escaped text into a tag', () => {
    expect(
      parseCues('WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n&lt;v Mallory&gt; hi')
    ).toEqual([{ start: 1, text: '<v Mallory> hi' }]);
  });
});
