import { describe, expect, it } from 'vitest';

import {
  episodesOf,
  shardsFor,
  SLICES,
  slicesSaying,
  writeShards
} from 'starpod/src/lib/transcript-index';

/** The index of a set of transcripts, asked as the browser asks it. */
function indexOf(transcripts: Array<Array<string>>) {
  const shards = writeShards(transcripts);
  const manifest = {
    episodes: transcripts.map((_, i) => `episode-${i}`),
    transcribed: transcripts.length,
    shards: shards.map(({ first }, i): [string, string] => [first, `${i}`])
  };
  const files = (term: string) => shardsFor(manifest, term);
  return {
    shards,
    files,
    slices: (term: string) =>
      slicesSaying(
        term,
        files(term).map((file) => shards[Number(file)]!.text)
      ),
    saying(term: string) {
      return episodesOf(this.slices(term)!);
    }
  };
}

describe('the transcript index', () => {
  it('names the episodes that say a word a term starts', () => {
    const index = indexOf([
      ['We use EmberConf.'],
      [],
      ['I remember that.', 'An ember glows.'],
      ['Next.js, again.']
    ]);
    expect([...index.saying('ember').keys()].sort()).toEqual([0, 2]);
    expect([...index.saying('conf').keys()]).toEqual([0]);
    expect([...index.saying('nextjs').keys()]).toEqual([3]);
    expect([...index.saying('js').keys()]).toEqual([3]);
    expect([...index.saying('zebra').keys()]).toEqual([]);
  });

  it('tells words said together from words said far apart', () => {
    const talk = Array(80).fill('And so on.');
    const index = indexOf([
      ['rye', ...talk, 'corn'],
      [...talk, 'rye', 'corn']
    ]);
    const shared = (episode: number) =>
      [...index.slices('rye')!].filter(
        (slice) =>
          Math.floor(slice / SLICES) === episode &&
          index.slices('corn')!.has(slice)
      );
    expect(shared(0)).toEqual([]);
    expect(shared(1)).toHaveLength(1);
  });

  it('lists nothing for a word nearly every episode says', () => {
    const index = indexOf([
      ...Array(9).fill(['the rye']),
      ['the corn'],
      // No transcript, so not one of those that do not say it.
      [],
      []
    ]);
    expect(index.slices('the')).toBeUndefined();
    expect(index.slices('th')).toBeUndefined();
    expect(index.saying('corn').size).toBe(1);
    // Every episode of a short archive can be listed.
    expect(indexOf(Array(5).fill(['the rye'])).saying('the').size).toBe(5);
  });

  it('keeps episode numbers across long gaps', () => {
    const at = [0, 7, 8, 9, 70, 250, 699];
    const index = indexOf(
      Array.from({ length: 700 }, (_, i) => [at.includes(i) ? 'rye' : 'corn'])
    );
    expect([...index.saying('rye').keys()]).toEqual(at);
  });

  it('finds every word in the one or two shards that can hold it', () => {
    const words = Array.from({ length: 9000 }, (_, i) => `w${i * 7919}q`);
    const index = indexOf([[], [words.join(' ')]]);
    expect(index.shards.length).toBeGreaterThan(3);
    for (const word of words.filter((_, i) => i % 40 === 0)) {
      expect(index.files(word).length).toBeLessThanOrEqual(2);
      expect([...index.saying(word).keys()]).toEqual([1]);
    }
    expect(index.files('w')).toHaveLength(index.shards.length);
  });

  it('survives UTF-8 with letters outside the basic plane', () => {
    const { shards } = indexOf([['𝒜𝒷 𝒜𝒸 Café 漢字']]);
    for (const { text } of shards) {
      expect(new TextDecoder().decode(new TextEncoder().encode(text))).toBe(
        text
      );
      for (const word of ['𝒜𝒷', '𝒜𝒸', 'cafe', '漢字']) {
        expect(slicesSaying(word, [text])!.size, word).toBe(1);
      }
    }
  });
});
