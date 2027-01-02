import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { introHtml, introSource, introText } from 'starpod/src/lib/collection-intro';

describe('a collection’s intro', () => {
  const warn = vi.spyOn(console, 'warn');
  beforeEach(() => void warn.mockImplementation(() => {}));
  afterEach(() => void warn.mockReset());

  it('drops raw HTML and unsafe links, and keeps their text', async () => {
    const html = await introHtml('<script>alert(1)</script>\n\n[here](javascript:alert(1)) <b onclick="x()">bold</b>');
    expect(html).not.toMatch(/script|onclick/);
    expect(html).toContain('here');
    expect(html).toContain('bold');
  });

  it.each(['javascript:alert(1)', '//evil.example', 'data:text/html,x'])('links nowhere for %s', async (href) => {
    expect(await introHtml(`[here](<${href}>)`)).toBe('<p><span>here</span></p>');
    expect(await introSource(`[here](<${href}>)`)).toBe('here');
  });

  it('keeps a link with a backslash on this site', async () => {
    expect(await introHtml('[here](</\\evil.example>)')).toContain('href="/%5Cevil.example"');
    expect(await introSource('[here](</\\evil.example>)')).toBe('here');
  });

  it('opens other sites in a tab and this one in place', async () => {
    const html = await introHtml('[a](https://example.com) [b](/about)');
    expect(html).toMatch(/<a href="https:\/\/example.com"[^>]*target="_blank"/);
    expect(html).toContain('<a href="/about">');
  });

  it('gives headings ids that cannot be the shell’s, and points links at them', async () => {
    const html = await introHtml('# Big\n\n## Player\n\n[down](#player) [again](#user-content-player)');
    expect(html).toContain('<h2 id="user-content-player">');
    expect(html.match(/href="#user-content-player"/g)).toHaveLength(2);
    expect(html).not.toMatch(/<h1|id="player"/);
  });

  it('points a link at a heading whose own id starts with the prefix', async () => {
    const html = await introHtml('## User content player\n\n[go](#user-content-player)');
    expect(html).toContain('<h2 id="user-content-user-content-player">');
    expect(html).toContain('href="#user-content-user-content-player"');
  });

  it('keeps code that opens the intro as code in the twin', async () => {
    expect(await introSource('\n    <script>alert(1)</script>\n')).toBe('    <script>alert(1)</script>');
  });

  it('leaves out of the twin what the page leaves out, and nothing else', async () => {
    const intro = [
      '<!-- Ask for more in spring. -->',
      '## Rates *and* terms',
      '<div onclick="x()">\nA block\n</div>',
      'A <b>bold</b> [link](/about), [another](javascript:alert(1)) and `<b>`.',
      '[Third][3] ![A photo](data:image/png;base64,AA)',
      '[3]: javascript:alert(3)',
      '<scr<b>ipt>alert(1)</scr<b>ipt>',
      '```html\n<b>shown</b>\n```'
    ].join('\n\n');
    expect((await introSource(intro)).replace(/\n{3,}/g, '\n\n')).toBe(
      ['## Rates *and* terms', 'A bold [link](/about), another and `<b>`.', '[Third][3] ', '```html\n<b>shown</b>\n```'].join('\n\n')
    );
  });

  it('is plain text in a description', async () => {
    expect(await introText('## New *here*?\n\nRead [who we are](/about).<!-- Soon. -->')).toBe('New here? Read who we are.');
  });
});
