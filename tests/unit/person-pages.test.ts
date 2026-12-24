import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Cast } from 'starpod/cast';
import type { FeedPerson } from 'starpod/src/lib/feed';
import { personLink } from 'starpod/src/lib/person-link';
import { personMarkdown } from 'starpod/src/lib/person-markdown';
import { personSlug } from 'starpod/src/lib/person-pages';
import type { Episode, Show } from 'starpod/src/lib/rss';
import type { Host } from 'starpod/src/utils/config';

const robbie: Host = {
  name: 'Robbie Wagner',
  bio: 'Hosts the show.',
  github: 'https://github.com/robbie',
  website: 'https://robbie.test'
};

let hosts: Array<Host>;
let cast: Cast;
let episodes: Array<Episode>;

vi.mock('virtual:starpod/config', () => ({
  default: {
    get hosts() {
      return hosts;
    }
  }
}));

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

/** Each page's id and the episodes on it. */
const listed = (pages: Map<string, { episodes: Array<Episode> }>) =>
  Object.fromEntries(
    [...pages].map(([id, page]) => [id, page.episodes.map(({ episodeSlug }) => episodeSlug)])
  );

beforeEach(() => {
  hosts = [robbie];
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

  it('gives one to a guest whose photo cannot be loaded', async () => {
    vi.stubGlobal('fetch', async () => {
      throw new Error('The photo host is down');
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    episodes = feed([guest('Photo Guest', { img: 'https://photos.test/guest.jpg' })]);
    const { personPages } = await build();

    expect([...(await personPages()).keys()]).toEqual(['photo-guest']);
    warn.mockRestore();
    vi.unstubAllGlobals();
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

  it('counts a profile once, whichever case its handle is written in', async () => {
    episodes = feed(
      [guest('Ada Lin', { href: 'https://github.com/AdaLin' })],
      [guest('Ada Lin', { href: 'https://github.com/adalin/' })]
    );
    const page = (await (await build()).personPages()).get('ada-lin')!;

    expect(page.links.map(({ href }) => href)).toEqual(['https://github.com/AdaLin']);
  });

  it('gives no first year when an episode of theirs has no date', async () => {
    episodes = feed([guest('Twice Here')], [guest('Twice Here')]);
    const { factLine, personPages } = await build();
    expect(factLine((await personPages()).get('twice-here')!)).toBe('Guest · 2 episodes · since 2026');

    Object.assign(episodes[1]!, { published: 0, undated: true });
    const undated = await build();
    expect(undated.factLine((await undated.personPages()).get('twice-here')!)).toBe(
      'Guest · 2 episodes'
    );
  });

  it('labels a link by where it goes, and refuses what is not a web address', () => {
    expect(personLink('https://x.com/ada')?.label).toBe('Twitter');
    expect(personLink('https://www.ada.dev/about')?.label).toBe('ada.dev');
    expect(personLink('javascript:alert(1)')).toBeUndefined();
    expect(personLink('ada.dev')).toBeUndefined();
  });

  it('writes a link so nothing in it can end the markdown link around it', () => {
    expect(personLink('https://ada.test/a>b?c=<d> e')?.href).toBe(
      'https://ada.test/a%3Eb?c=%3Cd%3E%20e'
    );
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

    expect(listed(pages)).toEqual({ 'adam~': ['episode-1', 'episode-2'] });
  });

  it('gives no one the id made for a name whose own is taken', async () => {
    cast.people = [person('adam', 'Adam Argyle'), person('rackis', 'Adam Rackis')];
    episodes = feed([guest('Adam'), guest('Adam 2')], [guest('Adam'), guest('Adam 2')]);
    const pages = await (await build()).personPages();

    expect(pages.size).toBe(2);
    expect(new Set([...pages.values()].map(({ slug }) => slug)).size).toBe(2);
  });

  it('never takes a cast id for the name that happens to spell it', async () => {
    cast.people = [person('adam', 'Jane Smith', { bio: 'Jane writes.' })];
    cast.appearances = [{ episode: 'episode-0', personId: 'adam', isHost: false }];
    episodes = feed([], [guest('Adam', { href: 'https://adam.test' })]);
    const pages = await (await build()).personPages();

    expect(listed(pages)).toEqual({ adam: ['episode-0'], 'adam~': ['episode-1'] });
    expect(pages.get('adam')).toMatchObject({ name: 'Jane Smith', links: [] });
  });

  it('tells names without a letter apart', async () => {
    episodes = feed([guest('!!!'), guest('???')], [guest('!!!'), guest('???')]);
    const { personHrefs, personPages } = await build();
    const pages = await personPages();
    const hrefOf = await personHrefs();

    expect([...pages.values()].map(({ name }) => name)).toEqual(['!!!', '???']);
    expect(new Set([...pages.keys()].map(hrefOf)).size).toBe(2);
  });

  it('is one person by one name, a host on one episode and a guest on another', async () => {
    episodes = feed([{ name: 'Rob Wagner', role: 'host' }], [guest('Rob Wagner')]);

    expect(listed(await (await build()).personPages())).toEqual({
      'robbie-wagner': ['episode-0', 'episode-1']
    });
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

describe('a name with accents, however each tag writes them', () => {
  // The same letters to a reader: "é" as one character, or "e" and an accent.
  const composed = 'Jos\u00e9 Garc\u00eda';
  const decomposed = 'Jose\u0301 Garci\u0301a';

  it('is one person, at the address their page’s file has', async () => {
    episodes = feed([guest(decomposed)], [guest(composed)]);
    const pages = [...(await (await build()).personPages()).values()];

    expect(pages.map(({ slug, episodes }) => [slug, episodes.length])).toEqual([
      ['jos\u00e9-garc\u00eda', 2]
    ]);
  });

  it('is the cast’s record of it, with nothing to warn about', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    cast.people = [person('jose', composed)];
    episodes = feed([guest(decomposed)], [guest(composed)]);

    expect([...(await (await build()).personPages()).keys()]).toEqual(['jose']);
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('a feed name that joins a cast record spelled differently', () => {
  let warnings: Array<string>;

  beforeEach(() => {
    warnings = [];
    const warn = vi.spyOn(console, 'warn').mockImplementation((message) => {
      warnings.push(String(message));
    });
    return () => warn.mockRestore();
  });

  it('says so once, and takes no link from the feed', async () => {
    cast.people = [person('eric', 'Eric Lee', { bio: 'Eric writes.' })];
    const erica = guest('Erica Lee', { href: 'https://erica.test' });
    episodes = feed([erica], [erica]);
    const pages = await (await build()).personPages();

    expect(pages.get('eric')).toMatchObject({ name: 'Eric Lee', links: [] });
    expect(warnings).toEqual([expect.stringMatching(/“Erica Lee”.*“Eric Lee”/)]);
  });

  it('says nothing about a name that differs only in case and punctuation', async () => {
    cast.people = [person('jd', 'J. Doe')];
    episodes = feed([guest('j doe', { href: 'https://jd.test' })]);
    const pages = await (await build()).personPages();

    expect(pages.get('jd')!.links.map(({ label }) => label)).toEqual(['jd.test']);
    expect(warnings).toEqual([]);
  });

  it('is someone else when the two have different links', async () => {
    cast.people = [person('eric', 'Eric Lee', { url: 'https://eric.test' })];
    cast.appearances = [{ episode: 'episode-0', personId: 'eric', isHost: false }];
    episodes = feed([], [guest('Erica Lee', { href: 'https://erica.test' })]);
    const pages = await (await build()).personPages();

    expect([...pages.values()].map(({ id, links }) => [id, links.map(({ label }) => label)])).toEqual([
      ['eric', ['eric.test']],
      ['erica-lee', ['erica.test']]
    ]);
    expect(warnings).toEqual([]);
  });

  it('is someone else when the feed links the record’s own name elsewhere', async () => {
    cast.people = [person('eric', 'Eric Lee')];
    episodes = feed(
      [guest('Eric Lee', { href: 'https://eric.test' })],
      [guest('Erica Lee', { href: 'https://erica.test' })]
    );

    expect([...(await (await build()).personPages()).keys()]).toEqual(['eric', 'erica-lee']);
  });

  it('is someone else when the config links the record’s own name elsewhere', async () => {
    hosts = [{ name: 'Eric Lee', bio: 'Eric hosts.', website: 'https://eric.test' }];
    cast.people = [person('eric', 'Eric Lee')];
    cast.appearances = [{ episode: 'episode-0', personId: 'eric', isHost: true }];
    episodes = feed([], [guest('Erica Lee', { href: 'https://erica.test' })]);
    const pages = await (await build()).personPages();

    expect(listed(pages)).toEqual({ eric: ['episode-0'], 'erica-lee': ['episode-1'] });
    expect(pages.get('erica-lee')!.links.map(({ label }) => label)).toEqual(['erica.test']);
  });

  it('is someone else when an earlier spelling joined with another link', async () => {
    cast.people = [person('jen', 'Jennifer Lee')];
    episodes = feed(
      [guest('Jenn Lee', { href: 'https://jenn-the-baker.test' })],
      [guest('Jen Lee', { href: 'https://jen.test' })],
      [guest('Jennifer Lee')]
    );

    expect(listed(await (await build()).personPages())).toEqual({
      jen: ['episode-1', 'episode-2'],
      'jenn-lee': ['episode-0']
    });
  });

  it('is the same person when any of their links agree, a host’s profiles included', async () => {
    cast.people = [
      person('jen', 'Jennifer Lee', { url: 'https://www.jen.test/' }),
      person('robbie', 'RobbieTheWagner', { url: 'https://robbie.test' })
    ];
    episodes = feed([
      guest('Jen Lee', { href: 'http://jen.test' }),
      guest('Robbie Wagner', { href: 'https://github.com/robbie' })
    ]);

    expect([...(await (await build()).personPages()).keys()]).toEqual(['jen', 'robbie']);
  });

  it('is the host whatever their links, as a feed often links its hosts to the network', async () => {
    cast.people = [person('robbie', 'RobbieTheWagner', { url: 'https://wagner.test' })];
    cast.appearances = [{ episode: 'episode-0', personId: 'robbie', isHost: true }];
    const network = { role: 'host', href: 'https://network.test' };
    episodes = feed([], [{ name: 'Rob Wagner', ...network }]);
    expect(listed(await (await build()).personPages())).toEqual({
      robbie: ['episode-0', 'episode-1']
    });

    cast.people = [];
    cast.appearances = [];
    expect(listed(await (await build()).personPages())).toEqual({
      'robbie-wagner': ['episode-1']
    });
  });
});

describe('configured hosts whose names are close', () => {
  const eric: Host = { name: 'Eric Lee', bio: 'Eric hosts.' };
  const erica: Host = { name: 'Erica Lee', bio: 'Erica hosts.' };

  it('are two people, though the cast has one of them', async () => {
    hosts = [erica, eric];
    cast.people = [person('eric', 'Eric Lee')];
    episodes = feed([]).map(({ people: _, ...episode }) => episode as Episode);
    const pages = await (await build()).personPages();

    expect([...pages].map(([id, { bio }]) => [id, bio])).toEqual([
      ['erica-lee', 'Erica hosts.'],
      ['eric', 'Eric hosts.']
    ]);
  });

  it('never put their bio on a guest of the cast with another link', async () => {
    hosts = [{ ...erica, website: 'https://erica.test' }];
    cast.people = [person('eric', 'Eric Lee', { url: 'https://eric.test' })];
    cast.appearances = [{ episode: 'episode-0', personId: 'eric', isHost: false }];
    episodes = feed([]);

    expect((await (await build()).personPages()).get('eric')).toMatchObject({
      bio: undefined,
      links: [{ href: 'https://eric.test/' }]
    });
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
    expect(slugs[0]).toMatch(/^j-doe~[0-9a-f]{8}$/);
    for (const slug of slugs) {
      expect(slug).toMatch(/^[a-z0-9~-]+$/);
    }
  });

  it('never makes an address that is another id as it stands', () => {
    for (const id of ['j.doe', 'adam~', '', '🎙️']) {
      expect(personSlug(personSlug(id))).not.toBe(personSlug(id));
    }
  });
});
