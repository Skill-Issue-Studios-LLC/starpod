import sanitizeHtml from 'sanitize-html';

/**
 * What show notes may be made of: text, links, lists, tables and pictures.
 * Classes, ids, styles and data attributes go, since they would take on the
 * site's own look and behavior.
 */
const OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: [
    ...['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'div', 'section', 'article', 'blockquote', 'pre', 'hr', 'br', 'wbr'],
    ...['ul', 'ol', 'li', 'dl', 'dt', 'dd', 'figure', 'figcaption', 'details', 'summary'],
    ...['table', 'caption', 'colgroup', 'col', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td'],
    ...['a', 'abbr', 'b', 'bdi', 'bdo', 'cite', 'code', 'del', 'em', 'i', 'ins', 'kbd', 'mark', 'q', 's', 'samp'],
    ...['small', 'span', 'strike', 'strong', 'sub', 'sup', 'time', 'u', 'var', 'img']
  ],
  allowedAttributes: {
    '*': ['dir', 'lang', 'title'],
    a: ['href', 'hreflang', 'rel', 'target'],
    col: ['span'],
    colgroup: ['span'],
    img: ['alt', 'decoding', 'height', 'loading', 'sizes', 'src', 'srcset', 'width'],
    li: ['value'],
    ol: ['reversed', 'start', 'type'],
    td: ['colspan', 'rowspan'],
    th: ['colspan', 'rowspan', 'scope'],
    time: ['datetime']
  },
  allowedSchemes: ['http', 'https', 'mailto', 'tel'],
  allowedSchemesByTag: { img: ['http', 'https'] },
  // These go with what is in them; any other tag leaves its text behind.
  nonTextTags: ['iframe', 'math', 'noembed', 'noframes', 'object', 'option', 'script', 'style', 'svg', 'template', 'textarea', 'title', 'xmp']
};

/**
 * A feed's show notes as HTML that is safe to put on a page. A feed is
 * written elsewhere, so its notes keep their formatting and nothing that runs.
 */
export const sanitizeNotes = (html: string) => sanitizeHtml(html, OPTIONS);
