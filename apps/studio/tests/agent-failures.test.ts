// What an assistant is told when something on our side breaks, here the
// database: that it is our fault and when to try again, and nothing of the
// query. Nor does any error, whoever logs it, hold the query's values: a
// site's token is one of them.
import { inspect } from 'node:util';

import { sql } from 'drizzle-orm';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';

const TOKEN = 'a-token-that-is-a-secret';

let db: typeof import('../src/server/db').db;
let routes: Record<string, () => Response | Promise<Response>>;

const url = new URL('https://starpod.studio/');
const asked = (method: string, headers: Record<string, string>, body?: object) =>
  ({ url, request: new Request(url, { method, headers, body: body && JSON.stringify(body) }) }) as never;

beforeAll(async () => {
  for (const key of ['VERCEL_TOKEN', 'POLAR_ACCESS_TOKEN', 'RESEND_API_KEY', 'BLOB_READ_WRITE_TOKEN']) delete process.env[key];
  process.env.TURSO_DATABASE_URL = ':memory:';
  ({ db } = await import('../src/server/db'));
  const { migrate } = await import('drizzle-orm/libsql/migrator');
  await migrate(db, { migrationsFolder: 'drizzle' });
  await db.run(sql`DROP TABLE show`);
  const sites = await import('../src/pages/api/v1/sites');
  const site = await import('../src/pages/api/v1/site/index');
  const preview = await import('../src/pages/api/v1/site/preview');
  const mcp = await import('../src/pages/mcp');
  const bearer = { authorization: `Bearer ${TOKEN}` };
  const call = (name: string, args: object) =>
    asked(
      'POST',
      { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }
    );
  const idempotencyKey = crypto.randomUUID();
  routes = {
    'POST /api/v1/sites': () => sites.POST(asked('POST', { 'idempotency-key': idempotencyKey }, { show: 'Any show' })),
    'GET /api/v1/site': () => site.GET(asked('GET', bearer)),
    'PATCH /api/v1/site': () => site.PATCH(asked('PATCH', bearer, { blurb: 'New' })),
    'POST /api/v1/site/preview': () => preview.POST(asked('POST', bearer)),
    create_site: () => mcp.ALL(call('create_site', { show: 'Any show', idempotencyKey })),
    get_site: () => mcp.ALL(call('get_site', { token: TOKEN })),
    update_settings: () => mcp.ALL(call('update_settings', { token: TOKEN, settings: { blurb: 'New' } })),
    rebuild_preview: () => mcp.ALL(call('rebuild_preview', { token: TOKEN }))
  };
});

let logged: string;
beforeEach(() => {
  logged = '';
  vi.spyOn(console, 'error').mockImplementation((...said) => {
    logged += said.map((part) => inspect(part)).join(' ');
  });
});
afterEach(() => void vi.restoreAllMocks());

const SAYS = 'Something on our side failed. Try again in a minute.';

test.each(['POST /api/v1/sites', 'GET /api/v1/site', 'PATCH /api/v1/site', 'POST /api/v1/site/preview'])('%s', async (route) => {
  const response = await routes[route]();
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: { code: 'unavailable', message: SAYS } });
  expect(logged).toContain('no such table');
  expect(logged).not.toContain(TOKEN);
});

test.each(['create_site', 'get_site', 'update_settings', 'rebuild_preview'])('the %s tool', async (tool) => {
  const answered = await (await routes[tool]()).text();
  const { result } = JSON.parse(answered.replace(/^[^{]*/, ''));
  expect(result.isError).toBe(true);
  expect(JSON.parse(result.content[0].text)).toEqual({ error: { code: 'unavailable', message: SAYS } });
  expect(logged).toContain('no such table');
  expect(logged).not.toContain(TOKEN);
});

// Astro logs what a page or a route throws: the claim page's look-up, and the
// routes that claim a site and put its link out.
test.each(['the claim page', 'the claim button', 'a new claim link'])('an error from %s names no token', async (from) => {
  const store = await import('../src/server/db/store');
  const claim = await import('../src/pages/api/claim/[token]');
  const failing: Record<string, () => unknown> = {
    'the claim page': () => store.getShowByClaimToken(TOKEN),
    'the claim button': () => claim.POST({ params: { token: TOKEN }, locals: { signedIn: { user: { id: 'u' } } } } as never),
    'a new claim link': () => store.setClaimToken('s', 'u', TOKEN)
  };
  const error = await Promise.resolve(failing[from]()).then(() => undefined, (thrown: unknown) => thrown);
  expect(inspect(error)).toContain('no such table');
  expect(inspect(error)).not.toContain(TOKEN);
});
