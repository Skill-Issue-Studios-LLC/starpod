/** First segments of the paths Starpod's own routes and files live under. */
export const RESERVED: ReadonlySet<string> = new Set([
  '404',
  '_astro',
  '_starpod',
  'about',
  'api',
  'contact',
  'episodes-index',
  'for-llms',
  'index',
  'pagefind',
  'people',
  'transcript-index'
]);

/**
 * RESERVED, and `collections` on a site that has some. Any other site keeps
 * its own page there, or an episode of that name.
 */
export const reservedPaths = (collections?: ReadonlyArray<unknown>): ReadonlySet<string> =>
  collections?.length ? new Set([...RESERVED, 'collections']) : RESERVED;
