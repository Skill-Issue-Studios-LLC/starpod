import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Cast } from 'starpod/cast';
import type { FeedPerson } from 'starpod/src/lib/feed-media';
import { personMarkdown } from 'starpod/src/lib/person-markdown';
import { personLink, personSlug } from 'starpod/src/lib/person-pages';
import type { Episode, Show } from 'starpod/src/lib/rss';

vi.mock('virtual:starpod/config', () => ({
  default: {
    hosts: [
      {
        name: 'Robbie Wagner',
        bio: 'Hosts the show.',
        github: 'https://github.com/robbie',
        website: 'https://robbie.test'
      }
    ]
  }
}));

let cast: Cast;
let episodes: Array<Episode>;

vi.mock('virtual:starpod/cast', () => ({
  name: 'test',
  keys: undefined,
  default: async () => cast
}));
vi.mock('starpod/src/lib/rss', () => ({ getAllEpisodes: async () => episodes }));

const guest = (name: string, more: Partial<FeedPerson> = {}): FeedPerson => ({
  name,
  role: 'guest',
  ...more
});

/** Episodes a day apart, newest first, each with the feed people given. */
const feed = (...people: Array<Array<FeedPerson>>) =>
  people.map(
    (people, index) =>
      ({
        id: `guid-${people.length}-${index}`,
        episodeSlug: `episode-${index}`,
        title: `Episode ${index}`,
        published: Date.UTC(2026, 0, 31 - index, 12),
        people
      }) as Episode
  );

const person = (id: string, name: string, more = {}) => ({ id, name, img: null, ...more });

/** The pages of the show set up above, as a fresh build makes them. */
async function build() {
  vi.resetModules();
  return import('starpod/src/lib/person-pages');
}

beforeEach(() => {
  cast = { people: [], appearances: [], sponsors: [], sponsorships: [] };
  episodes = [];
});

describe('who has a page', () => {
  it('leaves out someone on one episode with no photo, link or bio', async () => {
    episodes = feed([guest('Once Only')]);
    const { personHrefs, personPages } = await build();

    expect((await personPages()).size).toBe(0);
    expect((await personHrefs())('once-only')).toBe('/#guest=once-only');
  });

  it('gives one to someone with a second episode, or with a link', async () => {
    episodes = feed(
      [guest('Twice Here')],
      [guest('Twice Here'), guest('Linked Once', { href: 'https://linked.test' })]
    );
    const { personHrefs, personPages } = await build();

    expect([...(await personPages()).keys()]).toEqual(['twice-here', 'linked-once']);
    expect((await personHrefs())('twice-here')).toBe('/people/twice-here');
  });

  it('gives one to a guest the cast has a bio for', async () => {
    cast.people = [person('jane', 'Jane Guest', { bio: 'Jane writes.' })];
    cast.appearances = [{ episode: 'episode-0', personId: 'jane', isHost: false }];
    episodes = feed([]);
    const { personPages } = await build();

    expect((await personPages()).get('jane')).toMatchObject({ bio: 'Jane writes.', host: false });
  });

  it('counts a person tagged twice on one episode as on one', async () => {
    episodes = feed([guest('Twice Tagged'), { name: 'Twice Tagged', role: 'host' }]);
    expect((await (await build()).personPages()).size).toBe(0);
  });
});

describe('what a page says', () => {
  it('has a configured host’s bio and links, each address once', async () => {
    episodes = feed([{ name: 'Robbie Wagner', role: 'host', href: 'https://www.robbie.test/' }]);
    const { factLine, personPages } = await build();
    const page = (await personPages()).get('robbie-wagner')!;

    expect(page.bio).toBe('Hosts the show.');
    expect(page.links).toEqual([
      { href: 'https://www.robbie.test/', label: 'robbie.test' },
      { href: 'https://github.com/robbie', label: 'GitHub' }
    ]);
    expect(factLine(page)).toBe('Host · 1 episode');
  });

  it('shows no link, and says so, when one name has two addresses', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    episodes = feed(
      [guest('Alex Kim', { href: 'https://alex-the-chef.test' })],
      [guest('Alex Kim', { href: 'https://alex-the-coder.test' })]
    );
    const page = (await (await build()).personPages()).get('alex-kim')!;

    expect(page.links).toEqual([]);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('Alex Kim has more than one link'));
    warn.mockRestore();
  });

  it('labels a link by where it goes, and refuses what is not a web address', () => {
    expect(personLink('https://x.com/ada')?.label).toBe('Twitter');
    expect(personLink('https://www.ada.dev/about')?.label).toBe('ada.dev');
    expect(personLink('javascript:alert(1)')).toBeUndefined();
    expect(personLink('ada.dev')).toBeUndefined();
  });

  it('has a markdown twin whose text cannot turn into markup', async () => {
    episodes = feed([guest('Ada [x](y)', { href: 'https://ada.test' })]);
    const [page] = (await (await build()).personPages()).values();
    const markdown = personMarkdown(
      page!,
      [{ episode: page!.episodes[0]!, heard: 754 }],
      { title: 'The Show' } as Show,
      new URL('https://show.test')
    );

    expect(markdown).toContain('# Ada \\[x\\]\\(y\\)\n');
    expect(markdown).toContain(
      '- [Episode 0](https://show.test/episode-0.html.md) - January 31, 2026, first speaks at 12:34'
    );
  });
});

describe('telling people apart', () => {
  it('keeps two people of one name in the cast on their own pages', async () => {
    cast.people = [person('sam-1', 'Sam Lee'), person('sam-2', 'Sam Lee')];
    cast.appearances = [
      { episode: 'episode-0', personId: 'sam-1', isHost: false },
      { episode: 'episode-1', personId: 'sam-1', isHost: false },
      { episode: 'episode-2', personId: 'sam-2', isHost: false },
      { episode: 'episode-3', personId: 'sam-2', isHost: false }
    ];
    // The feed's Sam Lee could be either: neither gets these two episodes.
    episodes = feed([], [], [], [], [guest('Sam Lee')], [guest('Sam Lee')]);
    const pages = await (await build()).personPages();

    expect([...pages].map(([id, page]) => [id, page.episodes.map((e) => e.episodeSlug)])).toEqual([
      ['sam-1', ['episode-0', 'episode-1']],
      ['sam-2', ['episode-2', 'episode-3']],
      ['sam-lee', ['episode-4', 'episode-5']]
    ]);
  });

  it('never gives a name that could be several people one of their ids', async () => {
    cast.people = [person('adam', 'Adam Argyle'), person('rackis', 'Adam Rackis')];
    cast.appearances = [{ episode: 'episode-0', personId: 'adam', isHost: false }];
    episodes = feed([], [guest('Adam')], [guest('Adam')]);
    const pages = await (await build()).personPages();

    expect([...pages.keys()]).toEqual(['adam-2']);
  });

  it('puts two spellings the cast knows as one person on one page', async () => {
    cast.people = [person('jen', 'Jennifer Lee')];
    episodes = feed([guest('Jen Lee')], [guest('Jennifer Lee')]);
    const pages = await (await build()).personPages();

    expect([...pages.values()].map(({ name, episodes }) => [name, episodes.length])).toEqual([
      ['Jennifer Lee', 2]
    ]);
  });
});

describe('personSlug', () => {
  it('is the id where the id is safe in a URL', () => {
    expect(['ada-host', 'RobbieTheWagner', 'josé', 'नमिता'].map(personSlug)).toEqual([
      'ada-host',
      'RobbieTheWagner',
      'josé',
      'नमिता'
    ]);
  });

  it('keeps ids apart that would read the same, whoever else is on the show', () => {
    const slugs = ['j.doe', 'j/doe', 'j doe', 'j-doe', '../j-doe', '', '🎙️'].map(personSlug);

    expect(new Set(slugs).size).toBe(slugs.length);
    expect(slugs[0]).toMatch(/^j-doe-[0-9a-f]{8}$/);
    for (const slug of slugs) {
      expect(slug).toMatch(/^[a-z0-9-]+$/);
    }
  });
});
