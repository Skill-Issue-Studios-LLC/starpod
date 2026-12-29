// What a client that is not a browser gets for a path that is not there: an
// error it can act on, rather than a page it cannot read.

/** Whether an Accept header names markdown, and not to refuse it (`q=0`). */
export const asksForMarkdown = (accept: string | null): boolean =>
  (accept ?? '').split(',').some((range) => {
    const [type, ...params] = range.split(';').map((part) => part.trim().toLowerCase());
    return type === 'text/markdown' && !params.some((param) => /^q=0(\.0*)?$/.test(param));
  });

// A URL's path cannot hold a backtick or a newline unencoded, but the answer
// quotes what was asked for, so it leaves nothing to chance.
const quoted = (pathname: string) => pathname.replaceAll(/[`\r\n]/g, '');

/** A missing API endpoint, in the shape /api/v1 refuses with. */
export const jsonNotFound = (pathname: string): Response =>
  Response.json(
    {
      error: {
        code: 'not_found',
        message: `There is no API endpoint at ${pathname}.`,
        hint: 'The endpoints are described at /openapi.json.'
      }
    },
    { status: 404, headers: { 'cache-control': 'no-store', vary: 'Accept' } }
  );

/** A missing page, as markdown, saying where the pages are listed. */
export const markdownNotFound = (pathname: string, site: URL): string => `# Not found

There is no page at \`${quoted(pathname)}\` on Starpod Studio.

- [Every page, with a markdown copy of each](${new URL('/llms.txt', site)})
- [Every page, as a sitemap](${new URL('/sitemap.xml', site)})
- [What an AI assistant can do here](${new URL('/agents.html.md', site)})
- [The API, as OpenAPI](${new URL('/openapi.json', site)})
`;
