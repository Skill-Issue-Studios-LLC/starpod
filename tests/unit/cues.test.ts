import { describe, expect, it } from 'vitest';
import {
  jsonSegments,
  mergeIntoLines,
  parseMarkdownCues
} from 'starpod/src/lib/cues';

describe('parseMarkdownCues', () => {
  const markdown = [
    '[00:00:00] **Intro:** Welcome to the show. Pour a glass.',
    '[00:00:10] **Robbie Wagner:** Hey everybody. Good to be here.',
    '[00:00:20] **Adam Argyle:** Hi. I brought *the* whiskey.',
    '[00:00:30] **Robbie Wagner:** Great.',
    '[00:00:40] **Adam Argyle:** Cheers.'
  ].join('\n\n');
  const cues = parseMarkdownCues(markdown);

  it('reads Windows (CRLF) line endings the same way', () => {
    expect(parseMarkdownCues(markdown.replace(/\n/g, '\r\n'))).toEqual(cues);
  });

  it('reads bold speaker names and strips inline markdown', () => {
    expect(cues[0].n).toBe('Intro');
    expect(cues.find((cue) => cue.t.includes('brought'))?.t).toBe(
      'Hi. I brought the whiskey.'
    );
  });

  it('gives the two people who talk most the two signature voices', () => {
    const voiceOf = (name: string) => cues.find((cue) => cue.n === name)?.v;
    expect(voiceOf('Robbie Wagner')).toBe(0);
    expect(voiceOf('Adam Argyle')).toBe(1);
    expect(voiceOf('Intro')).toBe(2);
  });

  it('spreads sentences across their paragraph instead of stacking them', () => {
    const starts = cues.map((cue) => cue.s);
    expect(new Set(starts).size).toBe(starts.length);
    expect(starts).toEqual([...starts].sort((a, b) => a - b));
  });
});

describe('parseMarkdownCues with the speaker before the time', () => {
  const timeFirst = [
    '[00:09] **Robbie Wagner:** Hey everybody. Good to be here.',
    '[00:26] **Adam Argyle:** Hi. I brought *the* whiskey.',
    '[01:00:06] **Robbie Wagner:** Great.'
  ].join('\n\n');

  it.each([
    ['on one line', '$2 $1 '],
    ['without a space after either', '$2$1'],
    ['with the words on the next line', '$2 $1\n'],
    ['as headings', '##### $2 $1 ']
  ])('reads it %s, as it reads the time first', (_how, form) => {
    const speakerFirst = timeFirst.replace(/^(\[.+?\]) (\*\*.+?\*\*) /gm, form);
    expect(speakerFirst).toMatch(/\*\*Robbie Wagner:\*\* ?\[00:09\]/);
    expect(parseMarkdownCues(speakerFirst)).toEqual(parseMarkdownCues(timeFirst));
  });

  it('counts no blank paragraph', () => {
    expect(parseMarkdownCues('\n\n**Ada:** [00:00] Hello.\n\n')).toHaveLength(1);
  });

  // Without lines of its own, the episode plays the feed's.
  it('finds no lines when only a few of many paragraphs open that way', () => {
    const untimed = Array.from({ length: 5 }, (_, n) => `Paragraph ${n} has no time.`);
    expect(
      parseMarkdownCues(['**Intro:** [00:00] Welcome.', ...untimed, '**Ada:** [44:00] Bye.'].join('\n\n'))
    ).toEqual([]);
  });
});

describe('mergeIntoLines', () => {
  it('leaves voice unset for captions without speakers', () => {
    const lines = mergeIntoLines([
      { start: 0, text: 'Hello there.' },
      { start: 2, text: 'General Kenobi.' }
    ]);
    expect(lines.every((line) => line.v === undefined)).toBe(true);
  });

  it('starts a new line when the speaker changes', () => {
    const lines = mergeIntoLines([
      { start: 0, text: 'One', speaker: 'A' },
      { start: 1, text: 'two', speaker: 'A' },
      { start: 2, text: 'Three', speaker: 'B' }
    ]);
    expect(lines.map((line) => line.t)).toEqual(['One two', 'Three']);
  });
});

describe('jsonSegments', () => {
  it('reads the Podcast Namespace startTime/body fields', () => {
    expect(
      jsonSegments({ segments: [{ startTime: 0.5, body: ' Hello ', speaker: 'Alice' }] })
    ).toEqual([{ start: 0.5, text: 'Hello', speaker: 'Alice' }]);
  });

  it('reads times written as text, as Transistor writes them', () => {
    expect(
      jsonSegments({
        segments: [
          { speaker: 'Ada', startTime: '12.08', body: 'Hello' },
          { startTime: '00:01:02.5', body: 'Later' },
          { startTime: 'soon', body: 'Never' }
        ]
      })
    ).toEqual([
      { start: 12.08, text: 'Hello', speaker: 'Ada' },
      { start: 62.5, text: 'Later', speaker: undefined }
    ]);
  });

  it('also reads start/text, and drops segments without a time or text', () => {
    expect(
      jsonSegments({
        segments: [
          { start: 2, text: 'Hi' },
          { start: 3, text: '   ' },
          { text: 'No time' }
        ]
      })
    ).toEqual([{ start: 2, text: 'Hi', speaker: undefined }]);
  });
});
