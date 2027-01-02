// Requests to /mcp with nothing in them: a client's mistake, or the DELETE
// that ends a session, which this server doesn't have.
import { beforeAll, expect, test } from 'vitest';

let ALL: typeof import('../src/pages/mcp').ALL;

beforeAll(async () => {
  for (const key of ['VERCEL_TOKEN', 'POLAR_ACCESS_TOKEN', 'RESEND_API_KEY', 'BLOB_READ_WRITE_TOKEN']) delete process.env[key];
  process.env.TURSO_DATABASE_URL = ':memory:';
  ({ ALL } = await import('../src/pages/mcp'));
});

// As the server hands a request over: with a body to read, though nothing is in it.
const empty = (method: string) => {
  const url = new URL('https://starpod.studio/mcp');
  const headers = { 'content-type': 'application/json', accept: 'application/json, text/event-stream' };
  return ALL({ url, request: new Request(url, { method, headers, body: '' }) } as never);
};

test('a POST with an empty body is the client’s mistake', async () => {
  const response = await empty('POST');
  expect(response.status).toBe(400);
  expect(await response.json()).toMatchObject({ jsonrpc: '2.0', error: { code: -32700 } });
});

test('a DELETE is told the method isn’t allowed', async () => {
  const response = await empty('DELETE');
  expect(response.status).toBe(405);
  expect(response.headers.get('allow')).toContain('POST');
});
