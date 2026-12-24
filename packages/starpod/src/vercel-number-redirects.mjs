import { escapeRegex } from './vercel-md-negotiation.mjs';

// Vercel limits the routes of a deployment (2,048). Older numbers past this
// fall back to their static pages, which redirect in the browser, and to
// their markdown twins.
const MAX_REDIRECTS = 1000;

/**
 * Vercel routes that redirect an episode's short path, and its markdown twin,
 * to its slug's. Vercel adds the request's query to the location, and matches
 * ignoring case unless told not to: /Bonus must not catch a site's own /bonus.
 * Temporary, since which episode has a number follows the feed, and browsers
 * keep a permanent redirect after the feed is corrected.
 *
 * @param {Iterable<[alias: string, page: string]>} aliases Such as
 *   `['42', '/the-slug']`, newest episode first.
 * @param {string} [base] Astro's `base`. Optional in the request: Vercel gets
 *   the built files without it, so a proxy in front may have stripped it.
 */
export function numberRedirectRoutes(aliases, base = '/') {
  const root = base.replace(/\/$/, '');
  const prefix = root && `(?:${escapeRegex(root)})?`;
  return [...aliases].slice(0, MAX_REDIRECTS).map(([alias, page]) => ({
    src: `^${prefix}/${escapeRegex(alias)}((?:\\.html\\.md)?)$`,
    caseSensitive: true,
    headers: { Location: `${encodeURI(root + page)}$1` },
    status: 307
  }));
}
