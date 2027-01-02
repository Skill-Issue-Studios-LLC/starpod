/**
 * A collection's `intro`, which is markdown: as HTML for its page, as text for
 * a description, and as markdown for its `.html.md` twin. Server-only.
 */
import { createMarkdownProcessor, rehypeHeadingIds } from '@astrojs/markdown-remark';

interface Node {
  type: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: Array<Node>;
}

/** http(s), mail and phone links, and links within the site. */
const SAFE_HREF = /^(?:https?:\/\/|mailto:|tel:|\/(?![/\\\t\r\n])|#)/i;
const isSafeHref = (href: string) => SAFE_HREF.test(href);

/**
 * Markdown only: raw HTML and links or images with any other scheme are
 * dropped, since the text may come from a form rather than from whoever runs
 * the site. Links to other sites open a tab, so the player plays on.
 */
function plainMarkdown() {
  // The ids the headings had before the prefix.
  let headings: Set<unknown>;
  const idsIn = (node: Node): Array<unknown> => [
    ...(/^h[1-6]$/.test(node.tagName ?? '') ? [node.properties?.id] : []),
    ...(node.children ?? []).flatMap(idsIn)
  ];
  const clean = (node: Node) => {
    node.children = node.children?.filter((child) => child.type !== 'raw');
    const properties = node.properties ?? {};
    for (const name of ['href', 'src']) {
      const url = properties[name];
      if (typeof url === 'string' && !isSafeHref(url)) {
        console.warn(`[starpod] Left out "${url}" from a collection's intro: links and images start with https:// or /.`);
        delete properties[name];
        // A link to nowhere reads as plain text, not as a link.
        node.tagName = 'span';
      }
    }
    if (/^h[1-6]$/.test(node.tagName ?? '')) {
      // The page's title is its h1. The ids get a prefix, as GitHub's do, so
      // that a heading named "Player" can't take the player's id. Footnotes
      // refer to their label's id.
      if (node.tagName === 'h1') node.tagName = 'h2';
      if (properties.id && properties.id !== 'footnote-label') properties.id = `user-content-${properties.id}`;
    }
    const fragment = String(properties.href ?? '').match(/^#(.+)/)?.[1];
    // A link with the prefix already is to the final id, unless a heading had
    // that id to begin with ("User content player").
    if (fragment && (headings.has(fragment) || !fragment.startsWith('user-content-'))) {
      properties.href = `#user-content-${fragment}`;
    }
    if (node.tagName === 'a' && /^https?:/i.test(String(properties.href))) {
      Object.assign(properties, { rel: 'noopener', target: '_blank' });
    }
    node.children?.forEach(clean);
  };
  return (tree: Node) => {
    headings = new Set(idsIn(tree));
    clean(tree);
  };
}

const processor = createMarkdownProcessor({
  syntaxHighlight: false,
  // Before the prefix, or Astro would add its own ids after it.
  rehypePlugins: [rehypeHeadingIds, plainMarkdown as never]
});

export async function introHtml(markdown: string): Promise<string> {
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

/** The markdown for the twin, without what the page itself leaves out. */
export async function introSource(markdown: string): Promise<string> {
  const { metadata } = await (await sourceProcessor).render(markdown);
  const source = String(metadata.frontmatter.source);
  // The text on either side of a cut can join into a new tag.
  // Blank lines go from the start, but not the first line's indent, which can
  // make it code.
  return source === markdown ? source.replace(/^(?:[ \t]*\r?\n)+/, '').trimEnd() : introSource(source);
}

/** The text alone, for a meta description. */
export async function introText(markdown: string): Promise<string> {
  const { htmlToText } = await import('html-to-text');
  return htmlToText(await introHtml(markdown), {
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
