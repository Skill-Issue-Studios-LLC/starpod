// Messages from a site's contact form that go to the owner's webhook: what
// it is sent, what happens when it doesn't take one, and who may set it.
import { inspect } from 'node:util';

import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';

import { readWebhook, webhookKind } from '../src/lib/webhook';
import { hue } from '../src/server/model';
import type { ContactMessage } from '../src/server/platform/types';

let store: typeof import('../src/server/db/store');
let db: typeof import('../src/server/db').db;
let t: typeof import('../src/server/db/schema');
let platform: typeof import('../src/server/platform').platform;
let limits: typeof import('../src/server/limits');
let contactToken: typeof import('../src/server/contact-token').contactToken;
let siteContact: typeof import('../src/pages/api/site-contact').POST;
let settingsRoute: typeof import('../src/pages/api/shows/[id]/contact-webhook').PUT;

beforeAll(async () => {
  for (const key of ['VERCEL_TOKEN', 'POLAR_ACCESS_TOKEN', 'RESEND_API_KEY', 'BLOB_READ_WRITE_TOKEN', 'FETCH_PRIVATE_ADDRESSES']) delete process.env[key];
  process.env.TURSO_DATABASE_URL = ':memory:';
  ({ db } = await import('../src/server/db'));
  const { migrate } = await import('drizzle-orm/libsql/migrator');
  await migrate(db, { migrationsFolder: 'drizzle' });
  t = await import('../src/server/db/schema');
  store = await import('../src/server/db/store');
  limits = await import('../src/server/limits');
  ({ platform } = await import('../src/server/platform'));
  ({ contactToken } = await import('../src/server/contact-token'));
  ({ POST: siteContact } = await import('../src/pages/api/site-contact'));
  ({ PUT: settingsRoute } = await import('../src/pages/api/shows/[id]/contact-webhook'));
});

const DISCORD = 'https://discord.com/api/webhooks/123/secret-token';
const SLACK = 'https://hooks.slack.com/services/T0/B0/secret-token';
const OTHER = 'https://hooks.example.com/secret-token';

let emails: ContactMessage[];
/** What reached a webhook, and how it answers. */
let posts: { url: string; body: any; redirect: unknown }[];
let answer: () => Promise<Response>;
let log: ReturnType<typeof vi.spyOn>;

beforeEach(async () => {
  for (const table of [t.show, t.user, t.rateLimit]) await db.delete(table);
  await db.insert(t.user).values([
    { id: 'ada', name: 'Ada', email: 'ada@owner.example' },
    { id: 'grace', name: 'Grace', email: 'grace@owner.example' }
  ]);
  await store.saveShow({
    id: 'show',
    ownerId: 'ada',
    slug: 'show',
    feed: { url: 'https://example.com/feed.xml', title: 'The Show', description: '', people: [], fingerprint: 'f' },
    draft: {
      blurb: '',
      description: '',
      people: [],
      sponsors: [],
      platforms: {},
      rssFeed: 'https://example.com/feed.xml',
      theme: { accent: hue(292), mode: 'system' },
      analytics: true
    },
    published: null,
    publication: null,
    projectId: null,
    claimToken: 'tok',
    plan: { state: 'trial' }
  });
  emails = [];
  posts = [];
  answer = async () => new Response(null, { status: 204 });
  vi.spyOn(platform.mailer, 'sendContactMessage').mockImplementation(async (_email, message) => void emails.push(message));
  log = vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.stubGlobal('fetch', async (url: URL, init: RequestInit) => {
    posts.push({ url: String(url), body: JSON.parse(init.body as string), redirect: init.redirect });
    return answer();
  });
});

afterEach(() => {
  // The address is a secret, whatever went wrong.
  expect(JSON.stringify(log.mock.calls.map((call: unknown[]) => call.map(String)))).not.toContain('secret-token');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

let visitors = 0;
async function send(change: { name?: string; message?: string } = {}) {
  const request = new Request('https://studio.example/api/site-contact', {
    method: 'POST',
    headers: { authorization: `Bearer ${contactToken('show')}`, 'content-type': 'application/json' },
    body: JSON.stringify({ visitor: `visitor-${visitors++}`, name: 'Lee', email: 'lee@example.com', message: 'Hello!', ...change })
  });
  const response = (await siteContact({ request } as unknown as Parameters<typeof siteContact>[0])) as Response;
  const text = await response.text();
  expect(text).not.toMatch(/secret-token|owner\.example/);
  return { status: response.status, ...JSON.parse(text) };
}

async function choose(url: unknown, as = 'ada') {
  const request = new Request('https://studio.example/api/shows/show/contact-webhook', { method: 'PUT', body: JSON.stringify({ url }) });
  const locals = { signedIn: { user: { id: as, email: `${as}@owner.example` } } };
  const response = (await settingsRoute({ request, locals, params: { id: 'show' } } as unknown as Parameters<typeof settingsRoute>[0])) as Response;
  return { status: response.status, ...(await response.json()) };
}

test('with no webhook, messages are emailed', async () => {
  expect((await send()).status).toBe(200);
  expect(emails).toHaveLength(1);
  expect(posts).toEqual([]);
});

test('Discord gets an embed that can ping nobody and hides no link', async () => {
  await store.saveContactWebhook('show', 'ada', `${DISCORD}/slack?thread_id=9`);
  expect((await send({ message: '@everyone [free](https://bad.example) \\[x](https://bad.example)' })).status).toBe(200);
  expect(posts[0].url).toBe(`${DISCORD}?thread_id=9&wait=true`);
  expect(posts[0].body).toEqual({
    embeds: [
      {
        title: 'New message for The Show',
        description: '@everyone \\[free](https://bad.example) \\\\\\[x](https://bad.example)',
        fields: [
          { name: 'Name', value: 'Lee', inline: true },
          { name: 'Email', value: 'lee@example.com', inline: true }
        ]
      }
    ],
    allowed_mentions: { parse: [] }
  });
  expect(emails).toEqual([]);
});

test('a message that is too long for Discord once it is escaped is emailed whole', async () => {
  await store.saveContactWebhook('show', 'ada', DISCORD);
  await send({ message: 'x'.repeat(4000) });
  expect(posts[0].body.embeds[0].description).toHaveLength(4000);
  const long = `${'['.repeat(2100)}THE END`;
  expect((await send({ message: long })).status).toBe(200);
  expect(posts).toHaveLength(1);
  expect(emails).toEqual([expect.objectContaining({ message: long, webhookFailed: true })]);
});

test('an address the database fails to save is in no error', async () => {
  await db.run('ALTER TABLE show RENAME COLUMN contact_webhook TO gone');
  try {
    const error = await store.saveContactWebhook('show', 'ada', OTHER).catch((failed: Error) => failed);
    expect(error).toBeInstanceOf(Error);
    expect(inspect(error)).not.toContain('secret-token');
  } finally {
    await db.run('ALTER TABLE show RENAME COLUMN gone TO contact_webhook');
  }
});

test('Slack gets text in which a visitor can’t mention the channel', async () => {
  await store.saveContactWebhook('show', 'ada', SLACK);
  await send({ message: '<!channel> <https://bad.example|your bank> & co' });
  expect(posts).toEqual([
    {
      url: SLACK,
      redirect: 'manual',
      body: {
        text: 'New message for The Show\nFrom Lee (lee@example.com)\n\n&lt;!channel&gt; &lt;https://bad.example|your bank&gt; &amp; co',
        mrkdwn: false
      }
    }
  ]);
});

test('any other webhook gets the message as plain fields', async () => {
  await store.saveContactWebhook('show', 'ada', OTHER);
  await send();
  expect(posts[0].body).toEqual({ show: 'The Show', name: 'Lee', email: 'lee@example.com', message: 'Hello!' });
});

test.each([
  ['is gone', async () => new Response('Unknown Webhook', { status: 404 })],
  ['has moved', async () => new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/' } })],
  ['can’t be reached', async () => Promise.reject(new TypeError(`fetch failed: ${OTHER}`))],
  ['is too slow', async () => Promise.reject(new DOMException('The operation timed out', 'TimeoutError'))]
])('a message is emailed when the webhook %s', async (_, how) => {
  await store.saveContactWebhook('show', 'ada', OTHER);
  answer = how;
  expect((await send()).status).toBe(200);
  expect(posts).toHaveLength(1);
  expect(emails).toEqual([expect.objectContaining({ message: 'Hello!', webhookFailed: true })]);
});

test('messages to a webhook use up no emails, and still have an hourly cap', async () => {
  await store.saveContactWebhook('show', 'ada', SLACK);
  for (let n = 0; n < limits.MESSAGES_PER_SHOW_PER_HOUR; n++) expect((await send()).status).toBe(200);
  expect(await send()).toMatchObject({ status: 429, message: expect.stringMatching(/^This show is getting a lot of messages right now/) });
  expect(posts).toHaveLength(limits.MESSAGES_PER_SHOW_PER_HOUR);
  expect((await db.select().from(t.rateLimit)).filter(({ key }) => key === 'contact' || key.startsWith('contact:to:'))).toEqual([]);
});

test('a broken webhook doesn’t get past the cap on emails', async () => {
  await store.saveContactWebhook('show', 'ada', SLACK);
  answer = async () => new Response(null, { status: 500 });
  for (let n = 0; n < limits.EMAILED_MESSAGES_PER_SHOW_PER_DAY; n++) expect((await send()).status).toBe(200);
  expect(await send()).toMatchObject({ status: 429, error: { code: 'rate_limited' } });
  expect(emails).toHaveLength(limits.EMAILED_MESSAGES_PER_SHOW_PER_DAY);
});

test('a webhook is saved once it took a test message, and null goes back to email', async () => {
  expect(await choose(` ${DISCORD} `)).toEqual({ status: 200, url: DISCORD });
  expect(posts[0].body.embeds[0].description).toContain('This is a test.');
  expect(await store.contactWebhookOf('show', 'ada')).toBe(DISCORD);
  expect(await choose(null)).toEqual({ status: 200, url: null });
  expect(await store.contactWebhookOf('show', 'ada')).toBeUndefined();
  expect(posts).toHaveLength(1);
});

test('one that fails its test isn’t saved, and the one before it stays', async () => {
  await store.saveContactWebhook('show', 'ada', SLACK);
  answer = async () => new Response(null, { status: 404 });
  expect(await choose(DISCORD)).toEqual({ status: 422, error: expect.stringContaining('It answered with an error (404).') });
  expect(await store.contactWebhookOf('show', 'ada')).toBe(SLACK);
});

test.each(['', 'discord', 'http://hooks.example.com/x', 'https://me:pw@hooks.example.com/x', `https://hooks.example.com/${'x'.repeat(2000)}`])(
  'nothing is sent to %j',
  async (typed) => {
    expect((await choose(typed)).status).toBe(422);
    expect(posts).toEqual([]);
  }
);

test('nothing is sent inside the server’s own network', async () => {
  expect(await choose('https://169.254.169.254/latest')).toEqual({ status: 422, error: expect.stringContaining('It isn’t on the public internet.') });
  expect(posts).toEqual([]);
});

test('an account can only try so many webhooks an hour', async () => {
  for (let n = 0; n < limits.WEBHOOK_TRIES_PER_ACCOUNT_PER_HOUR; n++) expect((await choose(OTHER)).status).toBe(200);
  expect((await choose(OTHER)).status).toBe(429);
  expect(posts).toHaveLength(limits.WEBHOOK_TRIES_PER_ACCOUNT_PER_HOUR);
});

test('only the owner sets it, and a claim clears it, so messages go to the new owner', async () => {
  expect((await choose(OTHER, 'grace')).status).toBe(404);
  await store.saveContactWebhook('show', 'ada', OTHER);
  await store.takeLock('domain', 'show', 'claiming');
  await store.claimShow('tok', 'grace', 'claiming');
  expect(await store.saveContactWebhook('show', 'ada', OTHER)).toBe(false);
  expect((await send()).status).toBe(200);
  expect(posts).toEqual([]);
  expect(emails).toHaveLength(1);
});

test('names the services it knows', () => {
  for (const url of [DISCORD, 'https://ptb.discord.com/api/v10/webhooks/1/x', 'https://discordapp.com/api/webhooks/1/x']) {
    expect(webhookKind(url)).toBe('discord');
  }
  expect(webhookKind(SLACK)).toBe('slack');
  for (const url of ['https://discord.com.bad.example/api/webhooks/1/x', 'https://discord.com/invite/x', 'https://slack.com/x']) {
    expect(webhookKind(url)).toBe('other');
  }
  expect(readWebhook(` ${SLACK}\n`)).toEqual({ ok: true, url: SLACK });
});
