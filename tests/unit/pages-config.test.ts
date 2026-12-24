import { describe, expect, it } from 'vitest';

import { pageMarkdown, renderMarkdown } from 'starpod/src/lib/page-markdown';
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

describe('page markdown', () => {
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
});
