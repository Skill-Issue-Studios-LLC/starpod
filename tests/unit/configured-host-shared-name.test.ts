import { describe, expect, it, vi } from 'vitest';
import type { Cast } from 'starpod/cast';

// Two people in the cast share a display name: which of them is the
// configured host can't be told by name, so neither gets the host's links.
const cast: Cast = {
  people: [
    { id: 'robbie', name: 'Robbie Wagner', img: null },
    { id: 'robbie-2', name: 'Robbie Wagner', img: null }
  ],
  appearances: [
    { episode: 'guid-1', personId: 'robbie', isHost: true },
    { episode: 'guid-2', personId: 'robbie-2', isHost: true }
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
  getAllEpisodes: async () => [
    { id: 'guid-1', episodeSlug: 'one' },
    { id: 'guid-2', episodeSlug: 'two' }
  ]
}));

const { configuredHost } = await import('starpod/src/lib/people');

describe('configuredHost with a shared display name', () => {
  it('finds no one, rather than guess which person is the host', async () => {
    expect(await configuredHost('robbie')).toBeUndefined();
    expect(await configuredHost('robbie-2')).toBeUndefined();
  });
});
