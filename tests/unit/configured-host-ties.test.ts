import { describe, expect, it, vi } from 'vitest';
import type { Cast } from 'starpod/cast';

// A feed host's name that could be two people links no one's profiles:
// here "Adam" could be either Adam in the cast, and two configured hosts
// are both named Rob Wagner.
const cast: Cast = {
  people: [
    { id: 'argyle', name: 'Adam Argyle', img: null },
    { id: 'rackis', name: 'Adam Rackis', img: null }
  ],
  appearances: [{ episode: 'guid-1', personId: 'argyle', isHost: true }],
  sponsors: [],
  sponsorships: []
};

const argyle = { name: 'Adam Argyle', bio: '', github: 'https://github.com/a' };
const rob = { name: 'Rob Wagner', bio: '', github: 'https://github.com/rob' };
const otherRob = {
  name: 'Rob Wagner',
  bio: '',
  github: 'https://github.com/rob2'
};

vi.mock('virtual:starpod/config', () => ({
  default: { hosts: [argyle, rob, otherRob] }
}));

vi.mock('virtual:starpod/cast', () => ({
  name: 'test',
  keys: undefined,
  default: async () => cast
}));

vi.mock('starpod/src/lib/rss', () => ({
  getAllEpisodes: async () => [
    { id: 'guid-1', episodeSlug: 'one' },
    {
      id: 'guid-2',
      episodeSlug: 'two',
      people: [
        { name: 'Adam', role: 'host' },
        { name: 'Robbie Wagner', role: 'host' }
      ]
    }
  ]
}));

const { configuredHost } = await import('starpod/src/lib/people');

describe('configuredHost for a feed host who could be two people', () => {
  it('still finds a host the cast names surely', async () => {
    expect(await configuredHost('argyle')).toBe(argyle);
  });

  it('finds no one when the name ties between two people in the cast', async () => {
    expect(await configuredHost('adam')).toBeUndefined();
  });

  it('finds no one when two configured hosts share the name it matches', async () => {
    expect(await configuredHost('robbie-wagner')).toBeUndefined();
    expect(await configuredHost('rob-wagner')).toBeUndefined();
  });
});
