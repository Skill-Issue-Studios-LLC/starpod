// An AI assistant makes a whole site through the MCP server, hands the
// podcaster the claim link, and loses its access the moment they claim it.
import { expect, hydrated, latestLink, test } from './fixture';

type Rpc = { result?: { content?: { text: string }[]; structuredContent?: Record<string, unknown>; isError?: boolean; tools?: { name: string }[] } };

let seq = 0;

// Every request in the suite comes from the same address, so the caps on
// creating sites are shared. Clearing the sites nobody claimed, as the hourly
// pass does, gives each run its own allowance.
test.beforeEach(async ({ page }) => {
  expect((await page.request.delete('/api/dev/unclaimed-sites')).status()).toBe(200);
});

/** One JSON-RPC call to /mcp, as a client that speaks Streamable HTTP does. */
async function rpc(page: import('@playwright/test').Page, method: string, params?: unknown) {
  const response = await page.request.post('/mcp', {
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      'mcp-protocol-version': '2025-06-18'
    },
    data: { jsonrpc: '2.0', id: ++seq, method, ...(params ? { params } : {}) }
  });
  expect(response.status(), `${method} answered ${response.status()}`).toBe(200);
  const body = await response.text();
  // Either plain JSON or one SSE event holding it.
  const data = body.startsWith('{') ? body : body.split('\n').filter((line) => line.startsWith('data:')).pop()!.slice(5);
  return JSON.parse(data) as Rpc;
}

/** Calls a tool and answers with its structured output. */
async function call(page: import('@playwright/test').Page, name: string, args: object) {
  const { result } = await rpc(page, 'tools/call', { name, arguments: args });
  return { failed: result?.isError === true, out: (result?.structuredContent ?? JSON.parse(result!.content![0].text)) as Record<string, any> };
}

test('an assistant builds a site and the podcaster takes it over', async ({ page, feedUrl }) => {
  test.setTimeout(120_000);
  const stamp = Date.now();
  const slug = `agent-made-${stamp}`;
  const host = `host-${stamp}@example.com`;

  // The server says what it can do, with no account and no session.
  const listed = await rpc(page, 'tools/list');
  expect(listed.result?.tools?.map((tool) => tool.name).sort()).toEqual([
    'create_site',
    'get_site',
    'rebuild_preview',
    'update_settings'
  ]);

  // A key that is not a random UUID is refused, so nobody reaches a site by
  // guessing one.
  const guessable = await call(page, 'create_site', { show: feedUrl, slug, idempotencyKey: 'create-my-show' });
  expect(guessable.failed).toBe(true);
  expect(guessable.out.error.code).toBe('bad_request');
  expect(guessable.out.error.message).toContain('UUID');

  // It makes the site from the show's public feed.
  const key = crypto.randomUUID();
  const made = await call(page, 'create_site', { show: feedUrl, slug, idempotencyKey: key });
  expect(made.failed).toBe(false);
  expect(made.out.title).toBe('The Fixture Show');
  expect(made.out.address.slug).toBe(slug);
  expect(made.out.address.url).toBe(`https://${slug}.starpod.studio`);
  const token = made.out.token as string;
  expect(token).toMatch(/^[\w-]{43}$/);
  expect(made.out.claimUrl).toContain(`/claim/${token}`);
  expect(made.out.expiresAt).toMatch(/^\d{4}-\d{2}-\d{2}/);

  // Sending the same key with the same request again does not make a second
  // site; with a different show it is a different request, and the first
  // site's token stays out of the answer.
  const again = await call(page, 'create_site', { show: feedUrl, slug, idempotencyKey: key });
  expect(again.out.claimUrl).toBe(made.out.claimUrl);
  const elsewhere = await call(page, 'create_site', { show: feedUrl, slug: `${slug}-two`, idempotencyKey: key });
  expect(elsewhere.out.token).not.toBe(token);

  // It fills the site in, and the answer says what is left to do.
  const edited = await call(page, 'update_settings', { token, settings: { blurb: 'Five minutes of silence, weekly.' } });
  expect(edited.failed).toBe(false);
  expect(edited.out.settings.blurb).toBe('Five minutes of silence, weekly.');
  expect(edited.out.problems).toEqual([]);

  // And waits for the preview it can show the podcaster.
  await expect
    .poll(async () => (await call(page, 'get_site', { token })).out.preview.state, { timeout: 60_000, intervals: [1000] })
    .toBe('ready');
  const ready = await call(page, 'get_site', { token });
  expect(ready.out.preview.url).toBeTruthy();
  expect(ready.out.next).toContain('claim');

  // The podcaster opens the link. The page says where the site came from.
  await page.goto(made.out.claimUrl);
  await expect(page.getByRole('heading', { name: 'The Fixture Show' })).toBeVisible();
  const note = page.getByRole('complementary', { name: 'How this site was made' });
  await expect(note).toContainText('An AI assistant or tool made this site');
  await expect(note).toContainText('may not have asked for it');
  await expect(note).toContainText(/removed on \w+ \d+, \d{4}/);

  // They sign in and claim it.
  await page.getByRole('link', { name: 'Claim this site' }).click();
  await expect(page).toHaveURL(/\/sign-in\?next=/);
  await page.getByLabel('Email').fill(host);
  await page.getByRole('button', { name: 'Email me a link' }).click();
  await expect.poll(() => latestLink(host)).toBeTruthy();
  await page.goto(latestLink(host)!);
  await page.getByRole('button', { name: 'Claim this site' }).click();
  await expect(page).toHaveURL(new RegExp(`/app/${slug}$`));
  await hydrated(page);

  // The assistant's token is dead: it can neither read nor write.
  const read = await call(page, 'get_site', { token });
  expect(read.failed).toBe(true);
  expect(read.out.error.code).toBe('unauthorized');
  const write = await call(page, 'update_settings', { token, settings: { blurb: 'After the claim.' } });
  expect(write.failed).toBe(true);
  expect(write.out.error.code).toBe('unauthorized');

  // And the site still says what the assistant last saved, not what it tried after.
  await expect(page.getByLabel('Tagline')).toHaveValue('Five minutes of silence, weekly.');
});

test('a claim link opened after the site expired says so', async ({ page, feedUrl }) => {
  const made = await call(page, 'create_site', { show: feedUrl, slug: `too-late-${Date.now()}`, idempotencyKey: crypto.randomUUID() });
  expect(made.failed).toBe(false);
  await expect
    .poll(async () => ((await (await page.request.delete('/api/dev/unclaimed-sites')).json()) as { expired: string[] }).expired)
    .toContain(made.out.address.slug);
  expect((await page.goto(made.out.claimUrl))?.status()).toBe(404);
  await expect(page.getByRole('heading', { name: 'This link no longer works' })).toBeVisible();
  await expect(page.getByText('nobody claimed the site within 14 days')).toBeVisible();
});

test('the REST routes answer an agent the same way, and never from a cookie', async ({ page, feedUrl }) => {
  test.setTimeout(90_000);
  const stamp = Date.now();
  const slug = `agent-rest-${stamp}`;

  const created = await page.request.post('/api/v1/sites', {
    headers: { 'content-type': 'application/json', 'idempotency-key': crypto.randomUUID() },
    data: { show: feedUrl, slug }
  });
  expect(created.status()).toBe(201);
  const site = await created.json();
  const token = site.token as string;

  // Without the header, nothing: a signed-in session is not a way in.
  await page.goto(site.claimUrl);
  expect((await page.request.get('/api/v1/site')).status()).toBe(401);
  expect(await (await page.request.get('/api/v1/site')).json()).toMatchObject({ error: { code: 'unauthorized' } });

  const authorization = `Bearer ${token}`;
  const mine = await page.request.get('/api/v1/site', { headers: { authorization } });
  expect(mine.status()).toBe(200);
  expect((await mine.json()).address.slug).toBe(slug);

  // A setting that would break the site is named, by field.
  const refused = await page.request.patch('/api/v1/site', {
    headers: { authorization, 'content-type': 'application/json' },
    data: { rssFeed: 'javascript:alert(1)' }
  });
  expect(refused.status()).toBe(422);
  expect(await refused.json()).toMatchObject({
    error: { code: 'invalid_settings', fields: [{ field: 'rssFeed' }] }
  });

  // A body past the limit is turned away before it is stored.
  const huge = await page.request.patch('/api/v1/site', {
    headers: { authorization, 'content-type': 'application/json' },
    data: { blurb: 'x'.repeat(200_000) }
  });
  expect(huge.status()).toBe(413);
  expect(await huge.json()).toMatchObject({ error: { code: 'bad_request' } });

  // A token in the URL is not a credential.
  expect((await page.request.get(`/api/v1/site?token=${token}`)).status()).toBe(401);

  // The wrong method says which one to use, instead of serving a page.
  const wrong = await page.request.get('/api/v1/sites');
  expect(wrong.status()).toBe(405);
  expect(wrong.headers().allow).toBe('POST');

  // And the OpenAPI document describes what was just called.
  const spec = await (await page.request.get('/openapi.json')).json();
  expect(Object.keys(spec.paths)).toContain('/api/v1/site');
  expect(spec.paths['/api/v1/site'].patch.operationId).toBe('updateSettings');
});
