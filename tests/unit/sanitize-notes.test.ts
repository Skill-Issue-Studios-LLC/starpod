import { afterEach, describe, expect, it, vi } from 'vitest';

import { findNotesChapters } from 'starpod/src/lib/chapters';
import { sanitizeNotes } from 'starpod/src/lib/sanitize-notes';
import type { StarpodConfig } from 'starpod/src/utils/config';

vi.mock('starpod/src/lib/optimize-episode-image', () => ({
  optimizeImage: async (image?: string) => image,
  optimizeImageSet: async (image?: string) => image && { src: image }
}));

/** The notes as a browser reads them. */
const read = (html: string) => {
  const root = document.createElement('div');
  root.innerHTML = sanitizeNotes(html);
  return root;
};

describe('sanitizeNotes', () => {
  it('keeps the formatting, links, lists, tables and pictures notes are written with', () => {
    const notes = [
      '<h2>Links</h2><p>Some <strong>bold</strong>, <em>soft</em> and <code>code</code>.<br />Next</p>',
      '<ul><li><a href="https://example.com/a?b=1&amp;c=2" target="_blank" rel="noopener">One</a></li></ul>',
      '<ol start="3"><li>Three</li></ol><blockquote>Said</blockquote>',
      '<p><a href="mailto:hi@example.com">Mail</a> <a href="tel:+15555550100">Call</a> <a href="/about">About</a></p>',
      '<img src="https://example.com/a.jpg" alt="Art" width="10" height="20" />',
      '<table><tbody><tr><td colspan="2">Cell</td></tr></tbody></table>'
    ].join('');
    expect(sanitizeNotes(notes)).toBe(notes);
  });

  it('keeps plain text as it reads', () => {
    expect(read('Q&A: is 1 < 2?\nYes & no').textContent).toBe('Q&A: is 1 < 2?\nYes & no');
  });

  it('keeps nothing that runs', () => {
    const root = read(
      [
        '<p onclick="x()">One</p><script>x()</script><img src="x.png" onerror="x()">',
        '<svg onload="x()"><script>x()</script></svg><iframe src="https://example.com"></iframe>',
        '<object data="x"></object><embed src="x"><form action="x"><button formaction="x">Go</button></form>',
        '<base href="https://example.com"><meta http-equiv="refresh" content="0"><link rel="stylesheet" href="x">'
      ].join('')
    );
    expect(root.querySelectorAll('script, svg, iframe, object, embed, form, button, base, meta, link')).toHaveLength(0);
    const attributes = [...root.querySelectorAll('*')].flatMap((el) => el.getAttributeNames());
    expect(attributes.filter((name) => name.startsWith('on'))).toEqual([]);
    expect(root.textContent).toBe('OneGo');
  });

  it('keeps only links to the web, mail and phones', () => {
    const links = ['javascript:x()', ' JaVaScRiPt:x()', 'java\nscript:x()', 'data:text/html,x', 'vbscript:x'];
    for (const href of links) {
      expect(read(`<a href="${href}">Link</a>`).querySelector('a')?.hasAttribute('href')).toBe(false);
    }
    expect(read('<img src="data:image/svg+xml,x">').querySelector('img')?.hasAttribute('src')).toBe(false);
  });

  it("does not let notes take on the site's own look or behavior", () => {
    const el = read('<div class="fixed" id="notes" style="position:fixed" data-seek="3">Text</div>').firstElementChild!;
    expect(el.getAttributeNames()).toEqual([]);
  });

  it('leaves a chapter list readable', () => {
    const notes = '<p>Hi &amp; hello</p><p>00:00 Hello<br>01:30 The stage<br>03:00 Q&amp;A</p>';
    const { chapters, notes: rest } = findNotesChapters(sanitizeNotes(notes), 300);
    expect(chapters.map(({ start, title }) => [start, title])).toEqual([
      [0, 'Hello'],
      [90, 'The stage'],
      [180, 'Q&A']
    ]);
    expect(rest).toBe('<p>Hi &amp; hello</p>');
  });
});

describe("an episode's show notes", () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each(['description', 'content:encoded'])('are safe from <%s>', async (tag) => {
    const xml = `<rss xmlns:content="http://purl.org/rss/1.0/modules/content/"><channel><title>Show</title><item>
      <guid>1</guid><title>One</title><enclosure url="https://show.example/1.mp3" type="audio/mpeg"/>
      <${tag}><![CDATA[<p onclick="x()">Notes</p><script>x()</script>]]></${tag}>
    </item></channel></rss>`;
    vi.stubGlobal('fetch', async () => new Response(xml));
    vi.resetModules();
    const { getAllEpisodes } = await import('starpod/src/lib/rss');
    const [episode] = await getAllEpisodes({ rssFeed: 'https://feed.example/x.xml' } as StarpodConfig);
    expect(episode.content).toBe('<p>Notes</p>');
  });
});
