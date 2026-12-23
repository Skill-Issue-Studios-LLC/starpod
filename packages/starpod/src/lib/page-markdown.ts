/**
 * A config page's text: its markdown as HTML for the page, and the whole page
 * as markdown for its `.html.md` twin. Server-only.
 */
import { createMarkdownProcessor, rehypeHeadingIds } from '@astrojs/markdown-remark';

import { isSafeHref, type CustomPage, type PageSection } from '../utils/pages';

interface Node {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: Array<Node>;
}

/**
 * Where a link within a page's text goes: its headings' ids carry this prefix,
 * as GitHub's do, so that a heading named "Player" can't take the player's id.
 */
export const pageHref = (href: string) => href.replace(/^#(?!user-content-|$)/, '#user-content-');

/**
 * Markdown only: raw HTML and links or images with any other scheme are
 * dropped, since a page's text may come from a form rather than from whoever
 * runs the site. Links to other sites open a tab, so the player plays on.
 */
function plainMarkdown() {
  const clean = (node: Node) => {
    node.children = node.children?.filter((child) => child.type !== 'raw');
    const properties = node.properties ?? {};
    for (const name of ['href', 'src']) {
      const url = properties[name];
      if (typeof url === 'string' && !isSafeHref(url)) {
        console.warn(`[starpod] Left out "${url}" from a page: links and images start with https:// or /.`);
        delete properties[name];
        // A link to nowhere reads as plain text, not as a link.
        node.tagName = 'span';
      }
    }
    if (/^h[1-6]$/.test(node.tagName ?? '')) {
      // The page's title is its h1. Footnotes refer to their label's id.
      if (node.tagName === 'h1') node.tagName = 'h2';
      if (properties.id && properties.id !== 'footnote-label') properties.id = `user-content-${properties.id}`;
    }
    if (typeof properties.href === 'string') properties.href = pageHref(properties.href);
    if (node.tagName === 'a' && /^https?:/i.test(String(properties.href))) {
      Object.assign(properties, { rel: 'noopener', target: '_blank' });
    }
    node.children?.forEach(clean);
  };
  return clean;
}

const processor = createMarkdownProcessor({
  syntaxHighlight: false,
  // Before the prefix, or Astro would add its own ids after it.
  rehypePlugins: [rehypeHeadingIds, plainMarkdown as never]
});

export async function renderMarkdown(markdown: string): Promise<string> {
  return (await (await processor).render(markdown)).code;
}

interface Source extends Node {
  url?: string;
  position?: { start: { offset: number }; end: { offset: number } };
  children?: Array<Source>;
}

/** Cuts from the source what `plainMarkdown` drops from the HTML. */
function plainSource() {
  return (tree: Source, file: { value: unknown; data: { astro?: { frontmatter?: Record<string, unknown> } } }) => {
    let source = String(file.value);
    const cuts: Array<[from: number, to: number]> = [];
    const visit = ({ children = [], position, type, url }: Source) => {
      const [from, to] = [position?.start.offset ?? 0, position?.end.offset ?? 0];
      if (type === 'html') {
        cuts.push([from, to]);
      } else if (url !== undefined && !isSafeHref(url)) {
        // A link's words stay.
        cuts.push([from, children[0]?.position?.start.offset ?? to], [children.at(-1)?.position?.end.offset ?? to, to]);
      }
      children.forEach(visit);
    };
    visit(tree);
    for (const [from, to] of cuts.sort((a, b) => b[0] - a[0])) {
      source = source.slice(0, from) + source.slice(to);
    }
    file.data.astro!.frontmatter!.source = source;
  };
}

const sourceProcessor = createMarkdownProcessor({
  syntaxHighlight: false,
  remarkPlugins: [plainSource as never]
});

/** A page's markdown for its twin, without what the page itself leaves out. */
export async function markdownSource(markdown: string): Promise<string> {
  const { metadata } = await (await sourceProcessor).render(markdown);
  const source = String(metadata.frontmatter.source);
  // The text on either side of a cut can join into a new tag.
  return source === markdown ? source.trim() : markdownSource(source);
}

/** Markdown's text alone, for a meta description. */
export async function markdownText(markdown: string): Promise<string> {
  const { htmlToText } = await import('html-to-text');
  return htmlToText(await renderMarkdown(markdown), {
    wordwrap: false,
    selectors: [
      { selector: 'a', options: { ignoreHref: true } },
      { selector: 'img', format: 'skip' },
      ...[1, 2, 3, 4, 5, 6].map((level) => ({ selector: `h${level}`, options: { uppercase: false } }))
    ]
  })
    .replace(/\s+/g, ' ')
    .trim();
}

type Sponsor = { name: string; url: string };

function sectionMarkdown(section: PageSection, sponsors: Array<Sponsor>): string {
  switch (section.type) {
    case 'text':
      return section.body;
    case 'packages':
      return section.items
        .map(({ name, price, period, includes, link }) =>
          [
            `### ${name}: ${price}${period ? ` ${period}` : ''}`,
            includes.map((item) => `- ${item}`).join('\n'),
            link && `[${link.label}](${link.href})`
          ]
            .filter(Boolean)
            .join('\n\n')
        )
        .join('\n\n');
    case 'stats':
      return section.items
        .map(({ value, label, detail }) => `- **${value}** ${label}${detail ? ` (${detail})` : ''}`)
        .join('\n');
    case 'shares':
      return section.items.map(({ label, percent }) => `- ${label}: ${percent}%`).join('\n');
    case 'photos':
      return section.items
        .map(({ alt, caption }) => caption || alt)
        .filter(Boolean)
        .map((line) => `- Photo: ${line}`)
        .join('\n');
    case 'quotes':
      return section.items
        .map(({ text, name, detail, href }) => {
          const by = `${name}${detail ? `, ${detail}` : ''}`;
          return `${text.replace(/^/gm, '> ')}\n>\n> ${href ? `[${by}](${href})` : by}`;
        })
        .join('\n\n');
    case 'questions':
      return section.items.map(({ question, answer }) => `### ${question}\n\n${answer}`).join('\n\n');
    case 'sponsors':
      return sponsors.map(({ name, url }) => `- [${name}](${url})`).join('\n');
    case 'buttons':
      return section.items.map(({ label, href }) => `- [${label}](${href})`).join('\n');
  }
}

/** The page as markdown, for `/<path>.html.md`. */
export async function pageMarkdown(page: CustomPage, sponsors: Array<Sponsor>): Promise<string> {
  const sections = await Promise.all(
    page.sections.map(async (section) => {
      const body = sectionMarkdown(
        section.type === 'text'
          ? { ...section, body: await markdownSource(section.body) }
          : section.type === 'questions'
            ? {
                ...section,
                items: await Promise.all(
                  section.items.map(async (item) => ({ ...item, answer: await markdownSource(item.answer) }))
                )
              }
            : section,
        sponsors
      );
      return body
        ? [section.heading && `## ${section.heading}`, section.intro && (await markdownSource(section.intro)), body]
        : [];
    })
  );
  return `${[`# ${page.title}`, page.intro && (await markdownSource(page.intro)), ...sections.flat()]
    .filter(Boolean)
    .join('\n\n')}\n`;
}
