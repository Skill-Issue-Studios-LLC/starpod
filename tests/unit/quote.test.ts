import { beforeEach, describe, expect, it } from 'vitest';

import { linesOf, quotedLines, quotedWords, quoteFrom } from 'starpod/src/components/episode/quote';

const chip = (seconds: number) => `<button data-seek="${seconds}">00:00:${seconds}</button>`;
const turn = (seconds: number, words: string, { long = false, name = '' } = {}) =>
  `<p class="ep-turn"${long ? ' data-long' : ''}><span class="ep-turn-head">${chip(seconds)}${name && `<strong>${name}</strong>`}</span><span class="ep-turn-text">${words}</span></p>`;

let root: HTMLElement;
const show = (html: string) => {
  root.innerHTML = html;
};

/** The range from the first `from` to the end of the first `to`. */
function select(from: string, to = from) {
  const range = document.createRange();
  const find = (words: string): [Text, number] => {
    const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const at = texts.currentNode.textContent!.indexOf(words);
      if (at !== -1) {
        return [texts.currentNode as Text, at];
      }
    }
    throw new Error(`no "${words}"`);
  };
  range.setStart(...find(from));
  const [node, at] = find(to);
  range.setEnd(node, at + to.length);
  return range;
}

beforeEach(() => {
  root = document.createElement('article');
  document.body.replaceChildren(root);
});

describe('a quote', () => {
  it('runs from its line to the next line, in a feed transcript with no speakers', () => {
    show(turn(10, 'First words here.') + turn(14, 'Second words here.') + turn(20, 'Third.'));
    expect(quoteFrom(root, select('words here.'))).toEqual({
      moment: { start: 10, end: 15 },
      text: 'words here.'
    });
  });

  it('spans turns, leaving out their timestamps and names', () => {
    show(
      turn(10, 'First words.', { name: 'Ada' }) +
        turn(14, 'Second words.', { name: 'Grace' }) +
        turn(20, 'Third.', { name: 'Ada' })
    );
    expect(quoteFrom(root, select('First', 'Second'))).toEqual({
      moment: { start: 10, end: 21 },
      text: 'First words. Second'
    });
  });

  it('of the last line ends with the episode, where its length is known', () => {
    show(turn(10, 'First.') + turn(14, 'Last words.', { long: true }));
    const cues = [
      { s: 10, t: 'First.' },
      { s: 14, t: 'Last words.' }
    ];
    expect(quoteFrom(root, select('Last'), [], 299.4)?.moment).toEqual({ start: 14, end: 300 });
    expect(quoteFrom(root, select('First', 'Last'), cues, 299.4)?.moment).toEqual({
      start: 10,
      end: 300
    });
    expect(quoteFrom(root, select('Last'))?.moment).toEqual({ start: 14 });
    // The feed can have the length wrong.
    expect(quoteFrom(root, select('Last'), [], 12)?.moment).toEqual({ start: 14 });
    expect(quoteFrom(root, select('First'), [], 12)?.moment).toEqual({ start: 10, end: 15 });
  });

  it('of a last line said within the last second is told from one of the line before', () => {
    show(turn(10, 'First.') + turn(14, 'Bye.', { long: true }));
    const cues = [
      { s: 10.2, t: 'First.' },
      { s: 14.3, t: 'Bye.' }
    ];
    const lines = linesOf(root);
    const both = quoteFrom(root, select('First', 'Bye.'), cues, 15)!.moment;
    expect(quotedLines(lines, both)).toEqual(lines);
    expect(quotedWords(lines, lines[1]!, both, cues)?.toString()).toBe('Bye.');
    const first = quoteFrom(root, select('First'), cues, 15)!.moment;
    expect(quotedLines(lines, first)).toEqual([lines[0]]);
  });

  it('works on speaker-first paragraphs and the untimed ones after them', () => {
    show(
      `<p><strong>Ada:</strong> ${chip(5)} Hello there.</p><p>And more.</p><p><strong>Grace:</strong> ${chip(15)} Hi.</p>`
    );
    expect(quoteFrom(root, select('more'))).toEqual({ moment: { start: 5, end: 16 }, text: 'more' });
    expect(quoteFrom(root, select('Ada:', 'Hello'))?.text).toBe('Ada: Hello');
  });

  it('works on timed list items, counting the words of an item inside one once', () => {
    show(
      `<ul><li>${chip(5)} Hello there.</li>` +
        `<li>${chip(9)} Outer words.<ul><li>Inner words.</li></ul></li>` +
        `<li><p>${chip(15)} In a paragraph.</p></li>` +
        `<li>${turn(20, 'A turn.', { name: 'Ada' })}</li></ul>`
    );
    expect(quoteFrom(root, select('Hello'))).toEqual({
      moment: { start: 5, end: 10 },
      text: 'Hello'
    });
    const line = document.createRange();
    line.selectNodeContents(root.querySelector('li')!);
    expect(quoteFrom(root, line)?.text).toBe('Hello there.');
    expect(quoteFrom(root, select('Inner'))).toEqual({
      moment: { start: 9, end: 16 },
      text: 'Inner'
    });
    expect(quoteFrom(root, select('Outer', 'turn.'))?.text).toBe(
      'Outer words. Inner words. In a paragraph. A turn.'
    );
  });

  it('ends after the first line that starts later, when lines share a second', () => {
    show(turn(10, 'Yes.') + turn(10, 'No.') + turn(12, 'Maybe.'));
    expect(quoteFrom(root, select('Yes.'))?.moment).toEqual({ start: 10, end: 13 });
  });

  it('is nothing when only a timestamp or a name is selected', () => {
    show(turn(10, 'First.', { name: 'Ada' }));
    expect(quoteFrom(root, select('Ada'))).toBeNull();
  });

  it('is timed by the live lines inside a long turn', () => {
    show(turn(10, 'One one one. Two two two. Six six six.', { long: true }) + turn(40, 'Next.'));
    const cues = [
      { s: 10.4, t: 'One one one.' },
      { s: 20.6, t: 'Two two two.' },
      { s: 30.2, t: 'Six six six.' },
      { s: 40.1, t: 'Next.' }
    ];
    expect(quoteFrom(root, select('Two two two.'), cues)?.moment).toEqual({ start: 20, end: 31 });
    expect(quoteFrom(root, select('Six'), cues)?.moment).toEqual({ start: 30, end: 41 });
    // Its lines not loaded (yet): the turn's own times.
    expect(quoteFrom(root, select('Two'))?.moment).toEqual({ start: 10, end: 41 });

    // And back again: the link finds the words it was made from.
    const lines = linesOf(root);
    const words = quotedWords(lines, lines[0]!, { start: 20, end: 31 }, cues);
    expect(words?.toString()).toBe('Two two two.');
  });

  it('finds words again that were over before the next second', () => {
    show(turn(10, 'Yes. No, never. Maybe so.', { long: true }) + turn(40, 'Next.'));
    const cues = [
      { s: 10.4, t: 'Yes.' },
      { s: 10.8, t: 'No, never.' },
      { s: 20.2, t: 'Maybe so.' },
      { s: 40.1, t: 'Next.' }
    ];
    const moment = quoteFrom(root, select('Yes.'), cues)!.moment;
    expect(moment).toEqual({ start: 10, end: 11 });
    const lines = linesOf(root);
    // A link has whole seconds: the words sharing that second come along.
    expect(quotedWords(lines, lines[0]!, moment, cues)?.toString()).toBe('Yes. No, never.');
  });
});

describe("a link's lines", () => {
  const starts = (moment: { start: number; end?: number }) =>
    quotedLines(linesOf(root), moment).map((line) => line.start);

  beforeEach(() => show([10, 14, 14, 20].map((at) => turn(at, `At ${at}.`)).join('')));

  it('are the ones its quote came from', () => {
    expect(starts({ start: 10, end: 15 })).toEqual([10]);
    expect(starts({ start: 10, end: 21 })).toEqual([10, 14, 14]);
    expect(starts({ start: 20 })).toEqual([20]);
  });

  it('take in the untimed paragraphs and items that go on from them', () => {
    show(
      `<p>Before any time.</p>` +
        `<p><strong>Ada:</strong> ${chip(5)} Hello there.</p><p>And more.</p><ul><li>An item.</li></ul>` +
        `<ul><li>${turn(15, 'Hi.')}</li></ul><p>Still going.</p>`
    );
    const words = (moment: { start: number; end?: number }) =>
      quotedLines(linesOf(root), moment).map(({ el }) => el.textContent!.replace(/00:00:\d+/, '').trim());
    expect(words({ start: 5, end: 16 })).toEqual(['Ada:  Hello there.', 'And more.', 'An item.']);
    expect(words({ start: 15 })).toEqual(['Hi.', 'Still going.']);
  });

  it('are the untimed opening ones, for a quote of them', () => {
    show(`<p>Before any time.</p><ul><li>An item.</li></ul>${turn(5, 'Hello there.')}`);
    const { moment } = quoteFrom(root, select('any time'))!;
    expect(moment).toEqual({ start: 0, end: 6 });
    expect(quotedLines(linesOf(root), moment).map(({ el }) => el.textContent)).toEqual([
      'Before any time.',
      'An item.'
    ]);
  });

  it('are the line under way when the time falls inside one', () => {
    expect(starts({ start: 12 })).toEqual([10]);
    expect(starts({ start: 3 })).toEqual([]);
  });
});
