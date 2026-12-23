import { describe, expect, it, vi } from 'vitest';

// No cast source: the feed's `<podcast:person>` tags spell the hosts their
// own way, and the episode page still finds each configured host, for their
// profile links, by the feed's name for them.
const rob = { name: 'Rob Wagner', bio: '', github: 'https://github.com/rob' };
const adamA = { name: 'Adam Argyle', bio: '', github: 'https://github.com/a' };
const adamR = { name: 'Adam Rackis', bio: '', github: 'https://github.com/r' };

vi.mock('virtual:starpod/config', () => ({
  default: { hosts: [rob, adamA, adamR] }
}));

vi.mock('starpod/src/lib/rss', () => ({
  getAllEpisodes: async () => [
    {
      id: 'guid-1',
      episodeSlug: 'one',
      people: [
        { name: 'Robbie Wagner', role: 'host' },
        { name: 'Adam', role: 'host' },
        { name: 'Robbie Wagnerson', role: 'guest' }
      ]
    },
    {
      id: 'guid-2',
      episodeSlug: 'two',
      people: [
        { name: 'Rob Wagner', role: 'host' },
        { name: 'Adam', role: 'host' }
      ]
    }
  ]
}));

const { configuredHost, peopleBySlug } = await import('starpod/src/lib/people');

describe('configuredHost without a cast source', () => {
  it('finds a configured host by the feed’s name for them', async () => {
    const names = (await peopleBySlug()).get('one')?.map(({ name }) => name);
    expect(names).toEqual(['Robbie Wagner', 'Adam', 'Robbie Wagnerson']);
    expect(await configuredHost('Robbie Wagner')).toEqual(rob);
  });

  it('is one person, however the feed spells a host', async () => {
    const [one, two] = ['one', 'two'].map(async (slug) => (await peopleBySlug()).get(slug)!);
    expect((await one)![0]!.id).toBe((await two)![0]!.id);
    expect((await one)![1]!.id).not.toBe((await one)![0]!.id);
  });

  it('finds no one for a name that could be either of two hosts', async () => {
    expect(await configuredHost('Adam')).toBeUndefined();
  });

  it('finds no one for a guest', async () => {
    expect(await configuredHost('Robbie Wagnerson')).toBeUndefined();
  });
});
