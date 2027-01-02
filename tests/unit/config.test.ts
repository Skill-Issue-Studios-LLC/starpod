import { describe, expect, it } from 'vitest';

import {
  defineStarpodConfig,
  validateStarpodConfig,
  type StarpodConfig
} from 'starpod/src/utils/config';
import { castFile } from 'starpod/cast';
import starpod from 'starpod/src/index';
import siteConfig from '../../starpod.config';

const validConfig: StarpodConfig = {
  blurb: 'A test show.',
  description: 'A show for testing Starpod.',
  hosts: [{ name: 'Test Host', bio: 'Bio.', img: 'test-host.jpg' }],
  platforms: {},
  rssFeed: 'https://example.com/feed.xml'
};

describe('defineStarpodConfig', () => {
  it('returns a valid config unchanged', () => {
    expect(defineStarpodConfig(validConfig)).toEqual(validConfig);
  });

  it('accepts optional links and platform urls', () => {
    const config = defineStarpodConfig({
      ...validConfig,
      platforms: { spotify: 'https://open.spotify.com/show/abc' },
      links: [{ label: 'Store', href: 'https://example.com/store' }]
    });
    expect(config.links).toHaveLength(1);
  });

  it('accepts a known nav link icon and rejects an unknown one', () => {
    expect(
      defineStarpodConfig({
        ...validConfig,
        links: [{ label: 'Sponsor', href: '/sponsor', icon: 'sponsor' }]
      }).links?.[0].icon
    ).toBe('sponsor');
    expect(() =>
      validateStarpodConfig({
        ...validConfig,
        // @ts-expect-error: not one of the built-in icons
        links: [{ label: 'Odd', href: '/odd', icon: 'rocket' }]
      })
    ).toThrow(/link icon must be one of/);
  });

  it("accepts a sponsor from the cast, and refuses one without a cast", () => {
    const sponsor = { id: 'acme', role: 'Glassware sponsor', until: '2027-06-30' };
    expect(
      defineStarpodConfig({ ...validConfig, cast: castFile('./cast.json'), sponsor }).sponsor
    ).toEqual(sponsor);
    expect(() => validateStarpodConfig({ ...validConfig, sponsor })).toThrow(/needs cast too/);
  });

  it.each(['/about', 'https://acme.example/story', ' HTTPS://acme.example '])(
    "links a sponsor's second link to %j",
    (href) => {
      const sponsor = { id: 'acme', role: 'Sponsor', link: { label: 'Story', href } };
      expect(
        validateStarpodConfig({ ...validConfig, cast: castFile('./cast.json'), sponsor }).sponsor
          ?.link?.href
      ).toBe(href.trim());
    }
  );

  it.each(['//acme.example/story', '/\\acme.example', '/\t/acme.example', 'acme.example/story', ''])(
    "refuses %j as a sponsor's second link",
    (href) => {
      const sponsor = { id: 'acme', role: 'Sponsor', link: { label: 'Story', href } };
      expect(() =>
        validateStarpodConfig({ ...validConfig, cast: castFile('./cast.json'), sponsor })
      ).toThrow(/sponsor\.link\.href must be a page/);
    }
  );

  it("names what is wrong with a sponsor", () => {
    expect(() =>
      validateStarpodConfig({
        ...validConfig,
        cast: castFile('./cast.json'),
        sponsor: {
          id: 'acme',
          role: ' ',
          action: '',
          // @ts-expect-error: not a placement
          placements: ['title'],
          photo: 'photos/acme.webp',
          until: 'June'
        }
      })
    ).toThrow(
      /sponsor\.role is required[\s\S]*can be: sidebar, band[\s\S]*sponsor\.photo must be[\s\S]*sponsor\.action needs text[\s\S]*a date like/
    );
  });

  it('takes a funding link, or false to hide the one in the feed', () => {
    const url = 'https://example.com/support';
    for (const funding of [{ url }, { url, label: 'Join' }, false] as const) {
      expect(validateStarpodConfig({ ...validConfig, funding }).funding).toEqual(
        funding
      );
    }
    expect(() =>
      validateStarpodConfig({ ...validConfig, funding: { url: 'javascript:alert(1)' } })
    ).toThrow(/funding.*must be an http\(s\) URL/);
  });

  it('takes a Starpod credit that is on or off, and leaves it out by default', () => {
    expect(validateStarpodConfig({ ...validConfig, credit: true }).credit).toBe(true);
    expect(validateStarpodConfig(validConfig)).not.toHaveProperty('credit');
    expect(() =>
      validateStarpodConfig({ ...validConfig, credit: 'yes' as unknown as boolean })
    ).toThrow(/credit must be true or false/);
  });

  it('rejects a non-URL rssFeed and names the field', () => {
    expect(() =>
      validateStarpodConfig({ ...validConfig, rssFeed: 'not a url' })
    ).toThrow(/rssFeed must be a valid URL/);
  });

  it('rejects an empty hosts array', () => {
    expect(() =>
      validateStarpodConfig({ ...validConfig, hosts: [] })
    ).toThrow(/at least one host/);
  });

  it('rejects a missing blurb with the field path', () => {
    const { blurb: _blurb, ...withoutBlurb } = validConfig;
    expect(() =>
      validateStarpodConfig(withoutBlurb as StarpodConfig)
    ).toThrow(/blurb/);
  });

  it('reports every problem at once', () => {
    const broken = {
      ...validConfig,
      rssFeed: 'nope',
      hosts: []
    } as StarpodConfig;
    let message = '';
    try {
      validateStarpodConfig(broken);
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/rssFeed/);
    expect(message).toMatch(/at least one host/);
  });

  describe('a host img', () => {
    const withImg = (img?: string) => ({
      ...validConfig,
      hosts: [{ name: 'X', bio: '', ...(img === undefined ? {} : { img }) }]
    });

    it('is optional: the default avatar covers a missing photo', () => {
      expect(() => validateStarpodConfig(withImg())).not.toThrow();
    });

    it.each([
      'x.jpg',
      'x.jpeg',
      'x.png',
      'x.webp',
      'robbie.the.wagner.jpg',
      'https://example.public.blob.vercel-storage.com/hosts/x.png',
      'http://example.com/photo?id=7'
    ])('accepts %s', (img) => {
      expect(() => validateStarpodConfig(withImg(img))).not.toThrow();
    });

    it.each([
      ['an empty string', ''],
      ['a path with folders', 'people/x.jpg'],
      ['a relative path', './x.jpg'],
      ['a site path', '/src/img/people/x.jpg'],
      ['a Windows path', 'people\\x.jpg'],
      ['an unsupported extension', 'x.gif'],
      ['an uppercase extension the folder glob would miss', 'x.JPG'],
      ['no extension', 'x'],
      ['a hidden file', '.jpg'],
      ['another scheme', 'ftp://example.com/x.jpg'],
      ['a broken URL', 'https://']
    ])('rejects %s with a helpful message', (_, img) => {
      expect(() => validateStarpodConfig(withImg(img))).toThrow(
        /hosts\.0\.img: host img must be an http\(s\) URL or the filename of a \.jpeg, \.jpg, \.png or \.webp file in your site's src\/img\/people\//
      );
    });
  });

  it('takes the site options in the same object', () => {
    const config = defineStarpodConfig({
      ...validConfig,
      cast: castFile('./cast.json'),
      components: { Hosts: './src/components/MyHosts.astro' },
      customCss: ['./src/styles/theme.css'],
      head: [{ tag: 'meta', attrs: { name: 'robots', content: 'noindex' } }]
    });
    expect(config).toMatchObject({
      cast: { name: 'cast file', options: { path: './cast.json' } },
      components: { Hosts: './src/components/MyHosts.astro' },
      customCss: ['./src/styles/theme.css'],
      head: [{ tag: 'meta', attrs: { name: 'robots', content: 'noindex' } }]
    });
  });

  it('keeps the built-in component for an override left undefined', () => {
    const enabled = false;
    const config = validateStarpodConfig({
      ...validConfig,
      components: { Hosts: enabled ? './src/components/MyHosts.astro' : undefined }
    });
    expect(config.components).toEqual({ Hosts: undefined });
  });

  it('says what replaced database', () => {
    expect(() =>
      validateStarpodConfig({
        ...validConfig,
        // @ts-expect-error: removed in Starpod 3.0
        database: true
      })
    ).toThrow(/  - database: database was removed in Starpod 3\.0; .*cast: tursoCast\(\) from '@starpod\/turso'/);
  });

  it('refuses cast options that are not JSON', () => {
    expect(() =>
      validateStarpodConfig({
        ...validConfig,
        cast: { name: 'mine', entrypoint: './cast.ts', options: { when: new Date() } as never }
      })
    ).toThrow(/  - cast\.options: cast\.options must be JSON/);
  });

  it('names the path of a bad option', () => {
    let message = '';
    try {
      validateStarpodConfig({
        ...validConfig,
        // @ts-expect-error: a path, not a cast source
        cast: './cast.json',
        // @ts-expect-error: not a component Starpod has
        components: { Sidebar: './src/components/Sidebar.astro' },
        // @ts-expect-error: a path, not a list
        customCss: './src/styles/theme.css',
        head: [{ tag: 'meta', attrs: { name: 'description', content: 'Mine' } }]
      });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(/  - cast: cast must be a cast source: castFile\('\.\/cast\.json'\)/);
    expect(message).toMatch(/  - components\.Sidebar: components can replace: Breadcrumbs/);
    expect(message).toMatch(/  - customCss: customCss must be an array of paths/);
    expect(message).toMatch(/  - head\.0: Starpod writes <meta name="description">/);
  });
});

describe('starpod()', () => {
  it('refuses a second argument, showing the one-object shape', () => {
    expect(() =>
      // @ts-expect-error: Starpod 2's options argument
      starpod(validConfig, { database: true, head: [] })
    ).toThrow(
      /takes one config object[\s\S]*starpod\(\{\n    \.\.\.starpodConfig,\n    database: …,\n    head: …,\n  \}\)/
    );
  });

  it('still asks for a config when given none', () => {
    expect(() => starpod()).toThrow(/Missing podcast config/);
  });

  it("asks for the site's address when astro.config.mjs has none", async () => {
    const done = starpod(validConfig).hooks['astro:config:done'] as (options: unknown) => unknown;
    const options = { config: { base: '/', image: { service: {} } }, logger: console };
    await expect(done(options)).rejects.toThrow(/no `site` in astro\.config\.mjs/);
  });

  it('validates options passed in the one object', () => {
    expect(() =>
      starpod({
        ...validConfig,
        head: [{ tag: 'link', attrs: { rel: 'canonical', href: 'https://x.test' } }]
      })
    ).toThrow(/head\.0: Starpod writes <link rel="canonical">/);
  });
});

describe("the site's own config", () => {
  it('links to Apple Podcasts with a well-formed query', () => {
    const { pathname, search, searchParams } = new URL(
      siteConfig.platforms.apple!
    );
    expect(pathname).toMatch(/\/id1552776603$/);
    expect(search.lastIndexOf('?')).toBe(0);
    expect(searchParams.get('mt')).toBe('2');
  });
});
