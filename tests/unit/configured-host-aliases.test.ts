import { describe, expect, it, vi } from 'vitest';
import type { Cast } from 'starpod/cast';

// One host who goes by two names: the cast and config say RobbieTheWagner,
// and an episode the cast doesn't list names them Robbie Wagner in the feed.
// Both names are the same person, so both get their profile links.
const cast: Cast = {
  people: [{ id: 'robbie', name: 'RobbieTheWagner', img: null }],
  appearances: [{ episode: 'guid-1', personId: 'robbie', isHost: true }],
  sponsors: [],
  sponsorships: []
};

const robbie = {
  name: 'RobbieTheWagner',
  bio: '',
  github: 'https://github.com/RobbieTheWagner'
};

vi.mock('virtual:starpod/config', () => ({ default: { hosts: [robbie] } }));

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
      people: [{ name: 'Robbie Wagner', role: 'host' }]
    }
  ]
}));

const { configuredHost, peopleBySlug } = await import('starpod/src/lib/people');

describe('configuredHost for one host with two names', () => {
  it('links both names to the same host', async () => {
    expect(await configuredHost('RobbieTheWagner')).toBe(robbie);
    const episodeTwo = (await peopleBySlug()).get('two')!;
    expect(await configuredHost(episodeTwo[0]!.name)).toBe(robbie);
  });
});
