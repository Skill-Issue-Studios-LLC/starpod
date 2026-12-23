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

/** A section's id, made from its heading as a markdown heading's is, for a "#" link to go to. */
export const headingId = (heading: string) =>
  `user-content-${heading
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{M}\p{N}\s_-]/gu, '')
    .replace(/\s/g, '-')}`;

/** A link's attributes. Other sites open a tab, so the player plays on. */
export const linkTo = (href: string) => ({
  href: pageHref(href),
  ...(/^https?:/i.test(href) && { rel: 'noopener', target: '_blank' })
});

/**
 * Markdown only: raw HTML and links or images with any other scheme are
 * dropped, since a page's text may come from a form rather than from whoever
 * runs the site.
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
    if (typeof properties.href === 'string') Object.assign(properties, linkTo(properties.href));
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

const buttonLines = (buttons: Array<{ label: string; href: string }>) =>
  buttons.map(({ label, href }) => `- [${label}](${href})`).join('\n');

const photoLines = (photos: Array<NonNullable<CustomPage['photo']>>) =>
  photos
    .map(({ alt, caption, stat }) =>
      [caption || alt, stat && `**${stat.value}** ${stat.label}`].filter(Boolean).join(': ')
    )
    .filter(Boolean)
    .map((line) => `- Photo: ${line}`)
    .join('\n');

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
      return photoLines(section.items);
    case 'video':
      return `[${section.title}](${section.src})${section.caption ? `\n\n${section.caption}` : ''}`;
    case 'people':
      return section.items
        .map(({ name, role, facts, link }) =>
          [
            `### ${name}`,
            role,
            facts?.map((fact) => `- ${fact}`).join('\n'),
            link && `[${link.label}](${link.href})`
          ]
            .filter(Boolean)
            .join('\n\n')
        )
        .join('\n\n');
    case 'quotes':
      return section.items
        .map(({ text, name, detail, href, counts }) => {
          const by = `${name}${detail ? `, ${detail}` : ''}`;
          const drew = counts?.map(({ value, label }) => `${value} ${label}`).join(', ');
          return `${text.replace(/^/gm, '> ')}\n>\n> ${href ? `[${by}](${href})` : by}${drew ? `\n>\n> ${drew}` : ''}`;
        })
        .join('\n\n');
    case 'questions':
      return section.items.map(({ question, answer }) => `### ${question}\n\n${answer}`).join('\n\n');
    case 'sponsors':
      return section.items
        ? section.items
            .map(({ name, href, text }) => `- [${name}](${href})${text ? `: ${text}` : ''}`)
            .join('\n')
        : sponsors.map(({ name, url }) => `- [${name}](${url})`).join('\n');
    case 'buttons':
      return buttonLines(section.items);
  }
}

/** The page as markdown, for `/<path>.html.md`. */
export function pageMarkdown(page: CustomPage, sponsors: Array<Sponsor>): string {
  return `${[
    `# ${page.title}`,
    page.intro,
    page.photo && photoLines([page.photo]),
    page.buttons && buttonLines(page.buttons),
    ...page.sections.flatMap((section) => {
      const body = sectionMarkdown(section, sponsors);
      return body ? [section.heading && `## ${section.heading}`, section.intro, body] : [];
    })
  ]
    .filter(Boolean)
    .join('\n\n')}\n`;
}
