import { htmlToText } from 'html-to-text';

/** Show notes as plain text for search: no links' addresses, images or bullets. */
export function notesText(html: string): string {
  return htmlToText(html, {
    wordwrap: false,
    selectors: [
      { selector: 'a', options: { ignoreHref: true } },
      { selector: 'img', format: 'skip' },
      // No bullet: a snippet reads as prose. (An empty prefix means the
      // default, " * ".)
      { selector: 'ul', options: { itemPrefix: ' ' } },
      // Keep headings' own case, so "EmberConf" still splits at its
      // capital and snippets read as written.
      ...['h1', 'h2', 'h3', 'h4', 'h5', 'h6'].map((selector) => ({
        selector,
        options: { uppercase: false }
      }))
    ]
    // Links written out as their address ("Kubernetes: https://…") are
    // noise in a snippet and index "www" and "com".
  }).replace(/(?:https?:\/\/|www\.)\S+/g, '');
}
