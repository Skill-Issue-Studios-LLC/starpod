import { describe, expect, it } from 'vitest';

import { leftOff } from 'starpod/src/lib/left-off';

const HARD = 'The components are the easy part, and everybody finds that out sooner or later.';
const TEAMS = 'Getting four teams to agree on what a button is for takes a good deal longer.';

const said = (cues: Parameters<typeof leftOff>[0], seconds: number) =>
  leftOff(cues, seconds)?.lines.map((line) => line.t);

describe('leftOff', () => {
  it('gives the line being said, from its start', () => {
    const cues = [
      { s: 90, t: HARD },
      { s: 100, t: TEAMS },
      { s: 110, t: 'This was never heard at all.' }
    ];
    expect(leftOff(cues, 108)).toEqual({ at: 100, lines: [{ t: TEAMS }] });
  });

  it('gives the line before when the next had only just begun', () => {
    const cues = [
      { s: 90, t: HARD },
      { s: 100, t: TEAMS }
    ];
    expect(leftOff(cues, 101)).toEqual({ at: 90, lines: [{ t: HARD }] });
  });

  it('skips asides, and joins what they interrupted', () => {
    const cues = [
      { s: 90, t: 'So the hard part of a design system is', n: 'Lane', v: 0 },
      { s: 94, t: 'Uh huh.', n: 'Grace', v: 1 },
      { s: 95, t: 'getting four teams to agree on a button.', n: 'Lane', v: 0 },
      { s: 99, t: 'Yeah.', n: 'Grace', v: 1 }
    ];
    expect(leftOff(cues, 103)).toEqual({
      at: 90,
      lines: [
        {
          t: 'So the hard part of a design system is getting four teams to agree on a button.',
          n: 'Lane',
          v: 0
        }
      ]
    });
  });

  it('gives a short answer the question before it', () => {
    const cues = [
      { s: 80, t: HARD, n: 'Grace', v: 1 },
      { s: 90, t: 'What was the hard part, then?', n: 'Grace', v: 1 },
      { s: 94, t: 'Four teams and one button.', n: 'Lane', v: 0 }
    ];
    expect(leftOff(cues, 98)).toMatchObject({
      at: 80,
      lines: [{ n: 'Grace' }, { n: 'Lane', t: 'Four teams and one button.' }]
    });
  });

  it('keeps to the end of a long line, starting at one of its sentences', () => {
    const cues = [{ s: 100, t: `${HARD} ${TEAMS} ${HARD} ${TEAMS}` }];
    const passage = leftOff(cues, 122)!;
    expect(passage.lines[0]!.t.length).toBeLessThanOrEqual(161);
    expect(passage.lines[0]!.t).toMatch(/^(The components|Getting four)/);
    expect(passage.at).toBeGreaterThan(100);
    expect(passage.at).toBeLessThan(122);
  });

  it('marks a start in the middle of a sentence nobody punctuated', () => {
    const cues = [{ s: 100, t: 'and then we tried it again '.repeat(20).trim() }];
    expect(said(cues, 130)![0]).toMatch(/^… \S/);
  });

  it('keeps to its length over the lines of two speakers', () => {
    const answer = 'So the button was never the problem at all, then?';
    const cues = [
      { s: 90, t: `${HARD} ${TEAMS}`, n: 'Grace', v: 1 },
      { s: 101, t: answer, n: 'Lane', v: 0 }
    ];
    const { lines } = leftOff(cues, 106)!;
    expect(lines).toEqual([
      { t: TEAMS, n: 'Grace', v: 1 },
      { t: answer, n: 'Lane', v: 0 }
    ]);
    expect(lines.reduce((sum, line) => sum + line.t.length, 0)).toBeLessThanOrEqual(160);
  });

  it('finds the last words within a line that began long before them', () => {
    const cues = [
      { s: 100, t: 'This is a complete sentence about the current topic. '.repeat(30).trim() },
      { s: 220, t: TEAMS }
    ];
    const passage = leftOff(cues, 170)!;
    expect(passage.at).toBeGreaterThan(150);
    expect(passage.at).toBeLessThan(170);
    expect(passage.lines[0]!.t).toMatch(/^This is a complete sentence/);
  });

  it('gives a short recent sentence alone rather than with one from long before', () => {
    const cues = [
      { s: 60, t: HARD },
      { s: 90, t: 'Four teams and one button.' }
    ];
    expect(leftOff(cues, 100)).toEqual({ at: 90, lines: [{ t: 'Four teams and one button.' }] });
  });

  it('keeps all the words of a line with a line break in it', () => {
    const cues = [{ s: 100, t: 'The first half of this line is here\nand the second half comes after the break.' }];
    expect(leftOff(cues, 108)).toEqual({
      at: 100,
      lines: [{ t: 'The first half of this line is here and the second half comes after the break.' }]
    });
  });

  it('keeps to a sentence or two of a language written without spaces', () => {
    const sentence = (n: number) => `これは第${n}の文で、デザインシステムについて話しています。`;
    const cues = [{ s: 600, t: Array.from({ length: 20 }, (_, n) => sentence(n + 10)).join('') }];
    const passage = leftOff(cues, 640)!;
    // Six or so characters a second: the ninth sentence had begun by then.
    expect(passage.lines[0]!.t).toBe(`${sentence(17)}${sentence(18)}`);
    expect(passage.at).toBeGreaterThan(620);
    // A short line is no aside.
    expect(said([{ s: 600, t: 'ボタンは何のためにありますか？' }], 604)).toEqual(['ボタンは何のためにありますか？']);
  });

  it('cuts words that have neither spaces nor sentence ends', () => {
    const [text] = said([{ s: 600, t: 'あ'.repeat(600) }], 640)!;
    expect(text).toMatch(/^… あ{70,}$/);
    expect(text!.length).toBeLessThan(160);
  });

  it('gives nothing when an aside is all that was said lately', () => {
    expect(leftOff([{ s: 60, t: `${HARD} Right.` }], 96)).toBeNull();
  });

  it('gives nothing where nobody was speaking', () => {
    expect(leftOff([], 100)).toBeNull();
    expect(leftOff([{ s: 10, t: HARD }], 100)).toBeNull();
    expect(leftOff([{ s: 200, t: HARD }], 100)).toBeNull();
  });
});
