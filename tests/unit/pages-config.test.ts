import { describe, expect, it } from 'vitest';

import { headingId, pageHref, pageMarkdown, renderMarkdown, sectionIds } from 'starpod/src/lib/page-markdown';
import { validateStarpodConfig, type StarpodConfig } from 'starpod/src/utils/config';

const withPages = (pages: unknown) =>
  validateStarpodConfig({
    blurb: 'A test show.',
    description: 'A show for testing Starpod.',
    hosts: [{ name: 'Test Host', bio: '' }],
    platforms: {},
    rssFeed: 'https://example.com/feed.xml',
    pages
  } as StarpodConfig);

const page = (over: object) => ({ path: 'sponsor', title: 'Sponsor', sections: [], ...over });

describe('the pages option', () => {
  it.each(['sponsor', 'events/live-2026', '42'])('takes the path %s', (path) => {
    expect(withPages([page({ path })]).pages?.[0]?.path).toBe(path);
  });

  it.each([
    ['/sponsor', /without a leading slash/],
    ['Sponsor', /lowercase/],
    ['about', /already uses/],
    ['api/things', /already uses/],
    ['transcript-index', /already uses/]
  ])('refuses the path %s', (path, message) => {
    expect(() => withPages([page({ path })])).toThrow(message);
  });

  it('names a key it does not know, in a page or a section', () => {
    expect(() => withPages([page({ intr: 'Hello' })])).toThrow(/intr/);
    expect(() => withPages([page({ sections: [{ type: 'text', headng: 'Hi', body: 'x' }] })])).toThrow(/headng/);
  });

  it('refuses two pages at one path', () => {
    expect(() => withPages([page({}), page({})])).toThrow(/its own path/);
  });

  it('names the section types when one is unknown', () => {
    expect(() => withPages([page({ sections: [{ type: 'carousel' }] })])).toThrow(
      /type is one of: text, packages/
    );
  });

  it.each(['javascript:alert(1)', '//evil.example', '/\\evil.example', '/\t/evil.example', 'data:text/html,x'])('refuses a link to %s', (href) => {
    const sections = [{ type: 'buttons', items: [{ label: 'Go', href }] }];
    expect(() => withPages([page({ sections })])).toThrow(/href must be/);
  });
});

describe('a video', () => {
  const withVideo = (src: string, captions?: string) =>
    withPages([page({ sections: [{ type: 'video', title: 'Reel', src, captions }] })]);

  it('takes captions from this site only', () => {
    expect(() => withVideo('/reel.mp4', '/reel.vtt')).not.toThrow();
    for (const captions of ['https://media.example/reel.vtt', '//evil.example/reel.vtt', 'reel.vtt']) {
      expect(() => withVideo('/reel.mp4', captions)).toThrow(/captions must be/);
    }
  });

  it.each(['/video/reel.mp4', 'https://media.example/reel.mp4'])('plays %s', (src) => {
    expect(() => withVideo(src)).not.toThrow();
  });

  it.each(['reel.mp4', '//evil.example/reel.mp4', 'javascript:alert(1)', 'mailto:a@b.example', '#reel'])(
    'refuses %s',
    (src) => {
      expect(() => withVideo(src)).toThrow(/src must be/);
    }
  );
});

describe('page markdown', () => {
  it('gives a section heading the id a "#" link to it gets', () => {
    expect(`#${headingId('Who’s sponsored us?')}`).toBe(pageHref('#whos-sponsored-us'));
    expect(`#${headingId('हमारे प्रायोजक')}`).toBe(pageHref('#हमारे-प्रायोजक'));
  });

  const text = (heading?: string, body = 'Words.') => ({ type: 'text' as const, heading, body });

  it('gives sections with one heading an id each', async () => {
    const ids = await sectionIds({ sections: [text('Rates'), text(), text('Rates!'), text('Rates')] });
    expect(ids.map((id) => id?.replace('user-content-', ''))).toEqual(['rates', undefined, 'rates-1', 'rates-2']);
  });

  it('leaves a heading within the texts the id its links go to', async () => {
    const ids = await sectionIds({
      intro: '## Hello',
      sections: [
        text('Player', '## Player\n\n[down](#player)'),
        text('Hello'),
        { type: 'questions', heading: 'Why', items: [{ question: 'Why?', answer: '### Why' }] }
      ]
    });
    expect(ids).toEqual(['user-content-player-1', 'user-content-hello-1', 'user-content-why-1']);
  });

  it('writes plain text as it reads, not as markup', async () => {
    const [sponsor] = withPages([
      page({
        buttons: [{ label: 'Buy\n# now [here]', href: 'https://a.example/x_(y) z\u00a0é' }],
        sections: [
          { type: 'photos', items: [{ src: 'a.jpg', alt: '', caption: '*Not* bold' }] },
          { type: 'quotes', items: [{ text: '# One\n\nTwo', name: 'Ada' }] }
        ]
      })
    ]).pages!;
    expect(await pageMarkdown(sponsor!, [])).toBe(
      [
        '# Sponsor',
        '- [Buy \\# now \\[here\\]](https://a.example/x_%28y%29%20z%C2%A0é)',
        '- Photo: \\*Not\\* bold',
        '> \\# One\n>\n> Two\n>\n> Ada\n'
      ].join('\n\n')
    );
  });

  it('drops raw HTML and unsafe links, and keeps their text', async () => {
    const html = await renderMarkdown('<script>alert(1)</script>\n\n[here](javascript:alert(1)) <b onclick="x()">bold</b>');
    expect(html).not.toMatch(/script|onclick/);
    expect(html).toContain('here');
  });

  it('opens other sites in a tab and this one in place', async () => {
    const html = await renderMarkdown('[a](https://example.com) [b](/about)');
    expect(html).toMatch(/<a href="https:\/\/example.com"[^>]*target="_blank"/);
    expect(html).toContain('<a href="/about">');
  });

  it('gives headings ids that cannot be the shell’s, and points links at them', async () => {
    const html = await renderMarkdown('# Big\n\n## Player\n\n[down](#player)');
    expect(html).toContain('<h2 id="user-content-player">');
    expect(html).toContain('href="#user-content-player"');
    expect(html).not.toMatch(/<h1|id="player"/);
  });

  it('keeps a link copied from the page’s own address bar', async () => {
    expect(await renderMarkdown('## Player\n\n[down](#user-content-player)')).toContain('href="#user-content-player"');
  });

  it('leaves out of the twin what the page leaves out, and nothing else', async () => {
    const prose = [
      '<!-- Ask for more in spring. -->',
      '## Rates *and* terms',
      '<div onclick="x()">\nA block\n</div>',
      'A <b>bold</b> [link](/about), [another](javascript:alert(1)) and `<b>`.',
      '[Third][3] ![A photo](data:image/png;base64,AA)',
      '[3]: javascript:alert(3)',
      '<scr<b>ipt>alert(1)</scr<b>ipt>',
      '```html\n<b>shown</b>\n```'
    ].join('\n\n');
    const [sponsor] = withPages([
      page({
        intro: '<i>Hello</i>.',
        sections: [
          { type: 'text', intro: 'Read <!-- softly -->on.', body: prose },
          { type: 'questions', items: [{ question: 'Why?', answer: 'Because.<script>alert(1)</script>' }] }
        ]
      })
    ]).pages!;
    const twin = await pageMarkdown(sponsor!, []);
    expect(twin.replace(/\n{3,}/g, '\n\n')).toBe(
      [
        '# Sponsor',
        'Hello.',
        'Read on.',
        '## Rates *and* terms',
        'A bold [link](/about), another and `<b>`.',
        '[Third][3] ',
        '```html\n<b>shown</b>\n```',
        '### Why?',
        'Because.alert(1)\n'
      ].join('\n\n')
    );
  });

  it('leaves out a section with nothing in it', async () => {
    const [sponsor] = withPages([page({ sections: [{ type: 'sponsors', heading: 'Past sponsors' }] })]).pages!;
    expect(await pageMarkdown(sponsor!, [])).toBe('# Sponsor\n');
  });

  it('writes the whole page', async () => {
    const [sponsor] = withPages([
      page({
        intro: 'Hello.',
        sections: [
          { type: 'packages', heading: 'Buy', items: [{ name: 'Ad', price: '$5', includes: ['One read'] }] },
          { type: 'sponsors' }
        ]
      })
    ]).pages!;
    expect(await pageMarkdown(sponsor!, [{ name: 'Acme', url: 'https://acme.example' }])).toBe(
      '# Sponsor\n\nHello.\n\n## Buy\n\n### Ad: $5\n\n- One read\n\n- [Acme](https://acme.example)\n'
    );
  });

  it('writes the opening and every kind of card', async () => {
    const [sponsor] = withPages([
      page({
        photo: { src: 'a.jpg', alt: 'On stage', stat: { value: '2K', label: 'seats' } },
        buttons: [{ label: 'Talk to us', href: '/contact' }],
        sections: [
          { type: 'video', title: 'Reel', src: '/reel.mp4', caption: 'Ninety days' },
          {
            type: 'people',
            items: [{ name: 'Ada', role: 'Host', facts: ['Reads the ads'], link: { label: 'Site', href: 'https://ada.example' } }]
          },
          { type: 'quotes', items: [{ text: 'Hi.', name: 'Ada', counts: [{ value: '9', label: 'likes' }] }] },
          { type: 'sponsors', items: [{ name: 'Acme', href: 'https://acme.example', text: 'Makes things.' }] }
        ]
      })
    ]).pages!;
    expect(await pageMarkdown(sponsor!, [{ name: 'Someone else', url: 'https://else.example' }])).toBe(
      [
        '# Sponsor',
        '- Photo: On stage: **2K** seats',
        '- [Talk to us](/contact)',
        '[Reel](/reel.mp4)',
        'Ninety days',
        '### Ada',
        'Host',
        '- Reads the ads',
        '[Site](https://ada.example)',
        '> Hi.\n>\n> Ada\n>\n> 9 likes',
        '- [Acme](https://acme.example): Makes things.\n'
      ].join('\n\n')
    );
  });
});
