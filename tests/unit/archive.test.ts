import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Episode, Show } from 'starpod/src/lib/rss';

const peopleBySlug = vi.hoisted(() => vi.fn());
vi.mock('starpod/src/lib/people', () => ({
  faceOf: async (img: string | null) => img ?? 'avatar.svg',
  peopleBySlug
}));

const person = (id: string, isHost: boolean) => ({
  id,
  img: null,
  isHost,
  name: id.toUpperCase()
});
const episode = (episodeSlug: string) =>
  ({ episodeSlug, published: Date.UTC(2026, 5, 1) }) as Episode;

// Each test gathers people afresh: the module keeps them for the build.
async function archive() {
  vi.resetModules();
  return import('starpod/src/components/explorer/archive');
}

describe('the archive', () => {
  beforeEach(() => {
    peopleBySlug.mockReset();
  });

  it("gives the explorer's With filter the palette's people", async () => {
    peopleBySlug.mockResolvedValue(
      new Map([
        ['one', [person('ada', true), person('casey', false)]],
        ['two', [person('ada', true)]]
      ])
    );
    const { loadArchive, loadPeople } = await archive();
    const { people } = await loadArchive(
      [episode('one'), episode('two')],
      { image: 'show.png' } as Show
    );

    expect(people).toEqual(await loadPeople());
    expect(people.map(({ count, host, value }) => [value, count, host])).toEqual(
      [
        ['ada', 2, true],
        ['casey', 1, false]
      ]
    );
  });

  it('fails when the cast source does, rather than showing no one', async () => {
    peopleBySlug.mockRejectedValue(new Error('cast source is down'));
    const { loadPeople } = await archive();

    await expect(loadPeople()).rejects.toThrow('cast source is down');
  });
});
