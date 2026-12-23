import { escapeRegex } from './vercel-md-negotiation.mjs';

// Vercel limits the routes of a deployment (2,048). Older numbers past this
// fall back to their static pages, which redirect in the browser.
const MAX_REDIRECTS = 1000;

/**
 * Vercel routes that redirect an episode's short path, and its markdown twin,
 * to its slug's. Vercel adds the request's query to the location.
 *
 * @param {Iterable<[alias: string, page: string]>} aliases Such as
 *   `['42', '/the-slug']`, newest episode first.
 */
export function numberRedirectRoutes(aliases) {
  return [...aliases].slice(0, MAX_REDIRECTS).map(([alias, page]) => ({
    src: `^/${escapeRegex(alias)}((?:\\.html\\.md)?)$`,
    headers: { Location: `${encodeURI(page)}$1` },
    status: 308
  }));
}
