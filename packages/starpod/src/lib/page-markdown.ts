/**
 * A config page's text: its markdown as HTML for the page, and the whole page
 * as markdown for its `.html.md` twin. Server-only.
 */
import { createMarkdownProcessor } from '@astrojs/markdown-remark';

import { isSafeHref, type CustomPage, type PageSection } from '../utils/pages';

interface Node {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: Array<Node>;
}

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
        delete properties[name];
        // A link to nowhere reads as plain text, not as a link.
        node.tagName = 'span';
      }
    }
    if (node.tagName === 'a' && /^https?:/i.test(String(properties.href))) {
      Object.assign(properties, { rel: 'noopener', target: '_blank' });
    }
    node.children?.forEach(clean);
  };
  return clean;
}

const processor = createMarkdownProcessor({
  syntaxHighlight: false,
  rehypePlugins: [plainMarkdown as never]
});

export async function renderMarkdown(markdown: string): Promise<string> {
  return (await (await processor).render(markdown)).code;
}

/** Markdown's text alone, for a meta description. */
export async function markdownText(markdown: string): Promise<string> {
  const { htmlToText } = await import('html-to-text');
  return htmlToText(await renderMarkdown(markdown), {
    wordwrap: false,
    selectors: [{ selector: 'a', options: { ignoreHref: true } }]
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
export function pageMarkdown(page: CustomPage, sponsors: Array<Sponsor>): string {
  return `${[
    `# ${page.title}`,
    page.intro,
    ...page.sections.flatMap((section) => [
      section.heading && `## ${section.heading}`,
      section.intro,
      sectionMarkdown(section, sponsors)
    ])
  ]
    .filter(Boolean)
    .join('\n\n')}\n`;
}
