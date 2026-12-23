import { describe, expect, it, vi } from 'vitest';
import type { Cast } from 'starpod/cast';

// The config spells a host one way and the cast another: the episode page
// still finds the configured host, for their profile links, by the name the
// cast gives them.
const cast: Cast = {
  people: [
    { id: 'robbie', name: 'Robbie Wagner', img: null },
    { id: 'jane', name: 'Jane Guest', img: null }
  ],
  appearances: [
    { episode: 'guid-1', personId: 'robbie', isHost: true },
    { episode: 'guid-1', personId: 'jane', isHost: false }
  ],
  sponsors: [],
  sponsorships: []
};

const rob = { name: 'Rob Wagner', bio: '', github: 'https://github.com/rob' };

vi.mock('virtual:starpod/config', () => ({ default: { hosts: [rob] } }));

vi.mock('virtual:starpod/cast', () => ({
  name: 'test',
  keys: undefined,
  default: async () => cast
}));

vi.mock('starpod/src/lib/rss', () => ({
  getAllEpisodes: async () => [{ id: 'guid-1', episodeSlug: 'one' }]
}));

const { configuredHost, peopleBySlug } = await import('starpod/src/lib/people');

describe('configuredHost', () => {
  it('finds a configured host by the cast’s name for them', async () => {
    expect((await peopleBySlug()).get('one')?.[0]?.name).toBe('Robbie Wagner');
    expect(await configuredHost('Robbie Wagner')).toEqual(rob);
  });

  it('finds no one for a guest', async () => {
    expect(await configuredHost('Jane Guest')).toBeUndefined();
  });
});
