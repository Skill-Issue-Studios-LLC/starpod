import { createRequire } from 'node:module';

import { describe, expect, it } from 'vitest';

import rehypeTranscriptTimestamps from 'starpod/src/lib/rehype-transcript-timestamps.mjs';
import { withTranscriptTimestamps } from 'starpod/src/markdown-processor';

// As sites get them: Astro's default from Astro's dependencies, unified from
// Starpod's.
const from = (folder: string, name: string) =>
  import(createRequire(new URL(`../../${folder}/package.json`, import.meta.url)).resolve(name));
const { satteri } = await from('node_modules/astro', '@astrojs/markdown-satteri');
const { unified } = await from('packages/starpod', '@astrojs/markdown-remark');

type Processor = Parameters<typeof withTranscriptTimestamps>[0];

const remarkToc = () => () => {};
const rehypeOther = () => () => {};

// The shape `unified()` from @astrojs/markdown-remark returns, which a site
// passes as `markdown.processor`.
function sitesUnified(options: Record<string, unknown>) {
  return {
    name: 'unified',
    options: { remarkPlugins: [], rehypePlugins: [], ...options },
    createRenderer: async () => ({})
  } as unknown as Processor;
}

describe('withTranscriptTimestamps', () => {
  it("keeps a site's unified processor, its plugins and options, and adds the timestamps", () => {
    const site = sitesUnified({
      remarkPlugins: [remarkToc],
      rehypePlugins: [rehypeOther],
      smartypants: false
    });

    const processor = withTranscriptTimestamps(site);

    expect(processor).toBe(site);
    expect(processor.options).toMatchObject({
      remarkPlugins: [remarkToc],
      rehypePlugins: [rehypeOther, rehypeTranscriptTimestamps],
      smartypants: false
    });
  });

  it('adds the timestamps only once', () => {
    const site = sitesUnified({ rehypePlugins: [rehypeTranscriptTimestamps] });

    withTranscriptTimestamps(withTranscriptTimestamps(site));

    expect(site.options).toMatchObject({
      rehypePlugins: [rehypeTranscriptTimestamps]
    });
  });

  it("keeps Astro's own processor, its plugins and options, and adds the timestamps once", () => {
    const other = { name: 'other', element: () => {} };
    const site = satteri({ hastPlugins: [other], features: { gfm: false } });

    const processor = withTranscriptTimestamps(withTranscriptTimestamps(site));

    expect(processor).toBe(site);
    expect(site.options).toMatchObject({
      features: { gfm: false },
      hastPlugins: [other, { name: 'starpod-transcript-timestamps' }]
    });
  });

  it('swaps a processor that takes neither kind of plugin for unified', () => {
    const processor = withTranscriptTimestamps({
      name: 'another',
      options: {},
      createRenderer: async () => ({})
    } as unknown as Processor);

    expect(processor.name).toBe('unified');
    expect(processor.options).toMatchObject({
      rehypePlugins: [rehypeTranscriptTimestamps]
    });
  });
});

describe('a transcript', () => {
  const turn = (minute: number) =>
    `[00:${String(minute).padStart(2, '0')}:00] **Ada:** Words & <em>more</em> "words".`;
  const rendered = async (processor: Processor, markdown: string, name: string) => {
    const renderer = await withTranscriptTimestamps(processor).createRenderer({
      syntaxHighlight: false
    } as never);
    const { code } = await renderer.render(markdown, {
      fileURL: new URL(`file:///site/src/content/${name}`)
    } as never);
    const page = document.createElement('div');
    page.innerHTML = code;
    return page;
  };

  it('renders the same turns, chips and groups in either processor', async () => {
    const markdown = Array.from({ length: 45 }, (_, i) => turn(i)).join('\n\n');
    const pages = await Promise.all(
      [satteri(), unified()].map((processor) =>
        rendered(processor as Processor, markdown, 'transcripts/1.md')
      )
    );

    for (const page of pages) {
      expect(page.querySelectorAll('.ep-turns')).toHaveLength(3);
      expect(page.querySelectorAll('.ep-turns[hidden="until-found"]')).toHaveLength(2);
      expect(page.querySelectorAll('.ep-turn')).toHaveLength(45);
      expect(page.querySelector('.ep-turn-head')!.getAttribute('data-speaker')).toBe('Ada');
      expect(page.querySelectorAll('button')[1]!.getAttribute('data-seek')).toBe('60');
    }
    const [fast, slow] = pages.map((page) => page.innerHTML.replace(/\s+/g, ' ').trim());
    expect(fast).toBe(slow);
  });

  it.each(['[04\\:12] words', '&#91;04:12] words', '[04&#58;12] words', '[04&colon;12] words'])(
    'makes a chip of an escaped or encoded time: %s',
    async (markdown) => {
      for (const processor of [satteri(), unified()]) {
        const page = await rendered(processor as Processor, markdown, 'transcripts/1.md');
        expect(page.querySelector('button')?.getAttribute('data-seek')).toBe('252');
      }
    }
  );

  it('is told from another page with times in it, which is not grouped', async () => {
    const markdown = Array.from({ length: 45 }, (_, i) => turn(i)).join('\n\n');
    const page = await rendered(satteri() as Processor, markdown, 'posts/1.md');

    expect(page.querySelectorAll('.ep-turn')).toHaveLength(45);
    expect(page.querySelector('.ep-turns')).toBeNull();
  });
});
