import type { APIRoute } from 'astro';

export const prerender = false;

/**
 * Studio's MCP endpoint. The SDK is loaded here and nowhere else, so no other
 * page pays for it on a cold start.
 *
 * A browser's cross-site request is turned away before anything is read: the
 * Streamable HTTP transport requires that, against DNS rebinding. Clients
 * that are not browsers send no Origin.
 */
export const ALL: APIRoute = async ({ request, url }) => {
  const origin = request.headers.get('origin');
  if (origin && origin !== url.origin) {
    return Response.json(
      { jsonrpc: '2.0', error: { code: -32600, message: 'This endpoint does not answer cross-site browser requests.' } },
      { status: 403 }
    );
  }
  const { text } = await import('../server/agent-http');
  const { isProblem } = await import('../lib/agent-api');
  // Counted before the SDK sees it, so one call cannot send us a book.
  const sent = await text(request);
  if (isProblem(sent)) {
    return Response.json({ jsonrpc: '2.0', error: { code: -32600, message: sent.message } }, { status: sent.status });
  }
  const { mcpHandler } = await import('../server/mcp');
  // Not a copy of `request`: its body is read, and a copy that puts nothing in its place throws.
  const { method, headers, signal } = request;
  return mcpHandler(url.origin).fetch(new Request(request.url, { method, headers, signal, body: sent || null }));
};
