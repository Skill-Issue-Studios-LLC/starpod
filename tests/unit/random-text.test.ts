/**
 * Text from outside, made up at random: feeds, transcripts and notes in any
 * of the spellings a host may choose, and markdown from any words. The same
 * cases every time; to look for new ones:
 *   PROPERTY_RUNS=20000 PROPERTY_SEED=$RANDOM pnpm test:unit run tests/unit/random-text.test.ts
 */
import * as fc from 'fast-check';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { toString } from 'mdast-util-to-string';
import { expect, it } from 'vitest';

import { findNotesChapters } from 'starpod/src/lib/chapters';
import { escapeHtml } from 'starpod/src/lib/entities';
import { parseFeed } from 'starpod/src/lib/feed';
import { htmlToMarkdown, literalLine } from 'starpod/src/lib/llms';
import { formatClock } from 'starpod/src/lib/moment';
import { parseCues } from 'starpod/src/lib/transcript';

const numRuns = Number(process.env.PROPERTY_RUNS ?? 300);
const seed = Number(process.env.PROPERTY_SEED ?? 1);
const TIMEOUT = Math.max(30_000, numRuns * 20);

const check = <T extends [unknown, ...Array<unknown>]>(
  values: { [K in keyof T]: fc.Arbitrary<T[K]> },
  holds: (...values: T) => void
) => fc.assert(fc.property(...(values as never as [fc.Arbitrary<unknown>]), holds as never), { numRuns, seed });

/** Words with the pieces that parsers trip on, as one trimmed line. */
const wordsOf = (...pieces: Array<string>) =>
  fc
    .array(fc.oneof(fc.constantFrom('a', 'word', ' ', 'é', '😀', ...pieces), fc.constantFrom(...pieces)), {
      minLength: 1,
      maxLength: 7
    })
    .map((parts) => parts.join('').replace(/\s+/g, ' ').trim() || 'x');

const words = wordsOf('&', '&amp;', '<', '>', '<b>', '"', "'", ']', ']]', '007', '3.10', 'true', '__proto__');

/** Endless answers to "which way is this one written?". */
const choices = fc.array(fc.nat(11), { minLength: 30, maxLength: 120 });
/** Gives them from the first. Made anew in each run, or a run would depend on those before it. */
const chooser = (answers: Array<number>) => {
  let asked = 0;
  return <T>(...ways: Array<T>): T => ways[answers[asked++ % answers.length]! % ways.length]!;
};

const entities = (text: string) =>
  [...text].map((character) => `&#x${character.codePointAt(0)!.toString(16)};`).join('');

it('reads a feed the same however it is spelled', () =>
  check(
    [
      fc.record({
        title: words,
        items: fc.array(fc.record({ guid: words, title: words, notes: words, person: words, episode: fc.nat(400) }), {
          minLength: 1,
          maxLength: 3
        })
      }),
      choices
    ],
    (show, answers: Array<number>) => {
      const choose = chooser(answers);
      const gap = () => choose('', '\n  ', '\r\n', '<!-- <item> -->');
      const text = (name: string, value: string) => {
        const written = choose(
          escapeHtml(value),
          entities(value),
          value.includes(']]>') ? escapeHtml(value) : `<![CDATA[${value}]]>`
        );
        return `${gap()}<${name}>${written}</${name}${choose('', ' ')}>`;
      };
      const empty = (name: string, attribute: string, value: string) => {
        const quote = choose('"', "'");
        const written = `<${name} ${attribute}${choose('=', ' = ', '\n=')}${quote}${escapeHtml(value)}${quote}`;
        return gap() + choose(`${written}/>`, `${written} />`, `${written}></${name}>`);
      };
      const items = show.items.map(
        (item) =>
          `${gap()}<item>${text('guid', item.guid)}${text('title', item.title)}${text('content:encoded', item.notes)}${text('itunes:episode', String(item.episode))}${empty('enclosure', 'url', 'https://e.example/1.mp3?a=1&b=2')}${text('podcast:person', item.person)}${gap()}</item>`
      );
      const feed = parseFeed(`<rss><channel>${text('title', show.title)}${items.join('')}</channel></rss>`);

      expect(feed.title).toBe(show.title);
      expect(
        feed.items.map((item) => ({
          guid: item.guid,
          title: item.title,
          notes: item.content_encoded,
          person: item.people?.[0]?.name,
          episode: item.itunes_episode
        }))
      ).toEqual(show.items);
    }
  ), TIMEOUT);

it('reads the same cues from WebVTT and SRT, however they are spelled', () =>
  check(
    [
      fc.array(fc.record({ start: fc.integer({ min: 0, max: 36_000_000 }), text: words, speaker: fc.option(wordsOf('&', "'")) }), {
        minLength: 1,
        maxLength: 4
      }),
      fc.boolean(),
      choices
    ],
    (cues, srt: boolean, answers: Array<number>) => {
      const choose = chooser(answers);
      const end = choose('\n', '\r\n');
      const clock = (ms: number) => {
        const [hours, minutes, seconds] = [ms / 3_600_000, (ms / 60_000) % 60, (ms / 1000) % 60].map((part) =>
          String(Math.floor(part)).padStart(2, '0')
        );
        const short = !srt && hours === '00' && choose(true, false);
        return `${short ? '' : `${hours}:`}${minutes}:${seconds}${srt ? ',' : '.'}${String(ms % 1000).padStart(3, '0')}`;
      };
      const blocks = cues.map(({ start, text, speaker }, i) => {
        const line = `${clock(start)} --> ${clock(start + 1000)}${srt ? '' : choose('', ' align:start position:0%')}`;
        const spoken = choose(escapeHtml(text), escapeHtml(text).replaceAll(' ', end), `<i>${escapeHtml(text)}</i>`);
        const voice = speaker === null || srt ? '' : `<v${choose('', '.loud')} ${escapeHtml(speaker)}>`;
        return [...(srt ? [i + 1] : choose([], [`cue ${i}`])), line, voice + spoken].join(end);
      });
      const file = [...(srt ? [] : ['WEBVTT']), ...blocks].join(end + end) + choose('', end);

      expect(parseCues(file)).toEqual(
        cues.map(({ start, text, speaker }) => ({
          start: expect.closeTo(start / 1000, 3),
          text,
          ...(speaker !== null && !srt && { speaker })
        }))
      );
    }
  ), TIMEOUT);

it('finds the chapters in show notes, however the list is written', () =>
  check(
    [
      fc.uniqueArray(fc.integer({ min: 1, max: 7000 }), { minLength: 2, maxLength: 6 }),
      fc.array(wordsOf('&', '<', "'", '(', ')', '!', '#', '3').map((title) => `T${title}`), { minLength: 7, maxLength: 7 }),
      choices
    ],
    (later: Array<number>, titles: Array<string>, answers: Array<number>) => {
      const choose = chooser(answers);
      const starts = [0, ...later.toSorted((a, b) => a - b)];
      const chapters = starts.map((start, i) => ({ start, title: titles[i]! }));
      const around = choose(
        (time: string) => `${time} `,
        (time: string) => `${time} - `,
        (time: string) => `(${time}) `,
        (time: string) => `[${time}] – `,
        (time: string) => `• ${time}: `
      );
      const lines = chapters.map(({ start, title }) => around(formatClock(start)) + escapeHtml(title));
      const list = choose(
        `<p>${lines.join('<br>')}</p>`,
        `<p>${lines.join('<br />\n')}</p>`,
        `<ul>${lines.map((line) => `<li>${line}</li>`).join('')}</ul>`,
        lines.map((line) => `<p>${line}</p>`).join('\n')
      );

      expect(findNotesChapters(`<p>About it.</p>${list}<p>Bye.</p>`, starts.at(-1)! + 1).chapters).toEqual(chapters);
    }
  ), TIMEOUT);

type Node = ReturnType<typeof fromMarkdown>['children'][number];
const linksIn = (node: { type: string; children?: Array<Node> }): Array<Node & { type: 'link' }> => [
  ...(node.type === 'link' ? [node as Node & { type: 'link' }] : []),
  ...(node.children ?? []).flatMap((child) => linksIn(child as never))
];
const markup = ['[', ']', '(', ')', '\\', '`', '<', '>', '<b>', '!', '&', '&copy;', '#', '~'];

it('keeps a link in the notes a link, with its text and address', () =>
  check(
    [fc.constantFrom('See ', 'Wow!', ''), wordsOf(...markup), wordsOf(...markup, '*', '_')],
    (before: string, text: string, query: string) => {
      const href = `https://e.example/?q=${query}`;
      const markdown = htmlToMarkdown(`<p>${before}<a href="${escapeHtml(href)}">${escapeHtml(text)}</a>.</p>`);
      const links = linksIn(fromMarkdown(markdown)).map((link) => ({ text: toString(link), url: decodeURI(link.url) }));

      expect(links, markdown).toEqual([{ text, url: href }]);
    }
  ), TIMEOUT);

it('writes a line of text that markdown reads as nothing else', () =>
  check([wordsOf(...markup, '*', '_', '|', '-', '+', '=', '1.', '1)')], (text: string) => {
    const line = literalLine(text);

    expect(fromMarkdown(line).children, line).toMatchObject([{ type: 'paragraph', children: [{ type: 'text', value: text }] }]);
  }), TIMEOUT);
