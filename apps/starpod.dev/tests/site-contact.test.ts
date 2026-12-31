// What a visitor of a show's site gets back from its contact form, and what
// the show's owner gets by email.
import { eq } from 'drizzle-orm';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';

import { hue, type Plan } from '../src/server/model';
import { StillSending, type ContactMessage } from '../src/server/platform/types';

const background: Promise<unknown>[] = [];
vi.mock('@vercel/functions', async (original) => ({
  ...(await original<typeof import('@vercel/functions')>()),
  waitUntil: (work: Promise<unknown>) => void background.push(work)
}));

let store: typeof import('../src/server/db/store');
let db: typeof import('../src/server/db').db;
let t: typeof import('../src/server/db/schema');
let platform: typeof import('../src/server/platform').platform;
let limits: typeof import('../src/server/limits');
let HOUSE_ACCOUNT: typeof import('../src/server/house-account').HOUSE_ACCOUNT;
let contactToken: typeof import('../src/server/contact-token').contactToken;
let route: typeof import('../src/pages/api/site-contact').POST;

beforeAll(async () => {
  for (const key of ['VERCEL_TOKEN', 'POLAR_ACCESS_TOKEN', 'RESEND_API_KEY', 'BLOB_READ_WRITE_TOKEN']) delete process.env[key];
  process.env.TURSO_DATABASE_URL = ':memory:';
  ({ db } = await import('../src/server/db'));
  const { migrate } = await import('drizzle-orm/libsql/migrator');
  await migrate(db, { migrationsFolder: 'drizzle' });
  t = await import('../src/server/db/schema');
  store = await import('../src/server/db/store');
  limits = await import('../src/server/limits');
  ({ platform } = await import('../src/server/platform'));
  ({ HOUSE_ACCOUNT } = await import('../src/server/house-account'));
  ({ contactToken } = await import('../src/server/contact-token'));
  ({ POST: route } = await import('../src/pages/api/site-contact'));
});

/** Emails that went out: to whom, and what. */
let sent: [string, ContactMessage][];
const mailerDoes = (how: (email: string, message: ContactMessage) => Promise<void>) =>
  vi.spyOn(platform.mailer, 'sendContactMessage').mockImplementation(how);

beforeEach(async () => {
  for (const table of [t.show, t.user, t.rateLimit]) await db.delete(table);
  await db.insert(t.user).values([
    { id: 'ada', name: 'Ada', email: 'ada@owner.example' },
    { id: 'grace', name: 'Grace', email: 'grace@owner.example' },
    HOUSE_ACCOUNT
  ]);
  sent = [];
  mailerDoes(async (...email) => void sent.push(email));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const paid: Plan = { state: 'active', subscriptionId: 'sub_1' };

async function makeShow(id: string, { ownerId = 'ada', plan = paid, claimToken = null as string | null } = {}) {
  await store.saveShow({
    id,
    ownerId,
    slug: id,
    feed: { url: 'https://example.com/feed.xml', title: 'The Show', description: 'A show.', people: [], fingerprint: 'f' },
    draft: {
      blurb: 'A show.',
      description: 'A show.',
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
    claimToken,
    plan
  });
}

const typed = { visitor: '203.0.113.7', name: 'Lee Listener', email: 'lee@example.com', message: 'Hello!' };

/** What the site of `showId` gets for a message, and so what its visitor does. */
async function send(showId: string, change: Partial<typeof typed> = {}, token = contactToken(showId)) {
  const request = new Request('https://studio.example/api/site-contact', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ ...typed, ...change })
  });
  const response = (await route({ request } as unknown as Parameters<typeof route>[0])) as Response;
  const body = await response.text();
  // Whatever happens, the visitor must not learn who owns the show.
  expect(body + JSON.stringify([...response.headers])).not.toContain('owner.example');
  return { status: response.status, retryAfter: response.headers.get('retry-after'), ...JSON.parse(body) };
}

test('a message reaches the show’s owner, and a reply to it the visitor', async () => {
  await makeShow('show');
  expect(await send('show')).toMatchObject({ status: 200, message: 'Thanks! Your message is on its way to the show.' });
  expect(sent).toEqual([
    ['ada@owner.example', { id: expect.any(String), show: 'The Show', name: 'Lee Listener', replyTo: 'lee@example.com', message: 'Hello!' }]
  ]);
});

test('a name can’t add lines to the email’s headers, and a message keeps its own', async () => {
  await makeShow('show');
  await send('show', { name: ' Lee\r\nBcc: all@example.com\u0000 ', message: '\r\nOne\r\n\r\n<b>Two</b>\u0007\n' });
  expect(sent[0][1]).toMatchObject({ name: 'Lee Bcc: all@example.com', message: 'One\n\n<b>Two</b>' });
});

test.each([
  ['blank fields', { name: '  ', message: '\n' }, 'missing_fields', 'Missing required fields: name, message'],
  ['a message that is too long', { message: 'a'.repeat(4001) }, 'field_too_long', 'Your message is too long. Keep it to 4,000 characters.'],
  ['two addresses', { email: 'lee@example.com, all@example.com' }, 'invalid_email', expect.stringContaining('Check your email address')],
  ['a second header in the address', { email: 'lee@example.com\r\nBcc: all@example.com' }, 'invalid_email', expect.any(String)],
  ['an address no reply can reach', { email: 'lee@localhost' }, 'invalid_email', expect.any(String)]
])('%s: the visitor hears what to change, and nothing is sent', async (_, change, code, message) => {
  await makeShow('show');
  expect(await send('show', change)).toMatchObject({ status: 400, message, error: { code, message } });
  expect(sent).toEqual([]);
});

test('an address with an apostrophe is a good one', async () => {
  await makeShow('show');
  expect((await send('show', { email: "pat.o'neil+pod@example.co.uk" })).status).toBe(200);
});

test('only a site that Studio built can send, and only to its own show’s owner', async () => {
  await makeShow('show');
  await makeShow('other', { ownerId: 'grace' });
  const mac = contactToken('show').split('.')[1];
  for (const token of ['', 'show', 'show.', '.', `other.${mac}`, `${contactToken('show')}x`]) {
    expect(await send('show', {}, token)).toMatchObject({ status: 403, error: { code: 'not_available' } });
  }
  expect(sent).toEqual([]);
  await send('other');
  expect(sent.map(([email]) => email)).toEqual(['grace@owner.example']);
});

test('a preview’s form works for its owner, and one nobody has claimed says so', async () => {
  await makeShow('trial', { plan: { state: 'trial' } });
  expect((await send('trial')).status).toBe(200);
  await makeShow('unclaimed', { ownerId: HOUSE_ACCOUNT.id, plan: { state: 'trial' }, claimToken: 'tok' });
  expect(await send('unclaimed')).toMatchObject({ status: 403, message: expect.stringContaining('nobody has claimed') });
  expect(sent).toHaveLength(1);

  // The same build, once Grace has claimed the show, writes to Grace.
  await store.takeLock('domain', 'unclaimed', 'claiming');
  await store.claimShow('tok', 'grace', 'claiming');
  expect((await send('unclaimed')).status).toBe(200);
  expect(sent[1][0]).toBe('grace@owner.example');
});

test('a site keeps taking messages while a payment is late, and stops once its plan pauses or ends or the show is deleted', async () => {
  await makeShow('late', { plan: { state: 'past_due', subscriptionId: 'sub_1' } });
  expect((await send('late')).status).toBe(200);
  await makeShow('paused', { plan: { state: 'paused', subscriptionId: 'sub_1' } });
  await makeShow('ended', { plan: { state: 'canceled', subscriptionId: 'sub_1' } });
  await makeShow('deleted', { plan: { state: 'trial' } });
  await store.markDeleted('deleted', 'ada');
  for (const id of ['paused', 'ended', 'deleted', 'never-was']) {
    expect(await send(id)).toMatchObject({ status: 403, message: 'This form can’t send messages, so trying again won’t help.' });
  }
  expect(sent).toHaveLength(1);
});

test('one visitor may send five messages an hour, whichever shows they are to', async () => {
  await makeShow('show');
  await makeShow('other');
  for (let n = 0; n < limits.MESSAGES_PER_VISITOR_PER_HOUR; n++) {
    expect((await send(n % 2 ? 'show' : 'other', { message: `${n}` })).status).toBe(200);
  }
  const refused = await send('show');
  expect(refused).toMatchObject({ status: 429, error: { code: 'rate_limited' } });
  expect(refused.message).toMatch(/^You’ve sent a lot of messages in the last hour\. Try again in about \d+ minutes\.$/);
  expect(Number(refused.retryAfter)).toBeGreaterThan(0);
  expect((await send('show', { visitor: '203.0.113.8' })).status).toBe(200);
  expect(sent).toHaveLength(limits.MESSAGES_PER_VISITOR_PER_HOUR + 1);
});

test('the many IPv6 addresses of one connection are one visitor', async () => {
  await makeShow('show');
  for (let n = 1; n <= limits.MESSAGES_PER_VISITOR_PER_HOUR; n++) expect((await send('show', { visitor: `2001:db8:1:2::${n}` })).status).toBe(200);
  expect((await send('show', { visitor: '2001:db8:1:2:ffff::9' })).status).toBe(429);
  expect((await send('show', { visitor: '2001:db8:1:3::1' })).status).toBe(200);
});

test('a flood from many addresses stops at the show’s cap for the day, and other shows still get theirs', async () => {
  // Not over midnight, when the count starts over.
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse('2026-12-30T12:00:00.000Z') });
  await makeShow('show');
  await makeShow('other');
  for (let n = 0; n < limits.EMAILED_MESSAGES_PER_SHOW_PER_DAY + 3; n++) await send('show', { visitor: `198.51.100.${n}` });
  expect(await send('show')).toMatchObject({ status: 429, message: expect.stringMatching(/^This show has had a lot of messages today\. Try again in /) });
  expect((await send('other')).status).toBe(200);
  expect(sent).toHaveLength(limits.EMAILED_MESSAGES_PER_SHOW_PER_DAY + 1);
});

test('all shows together leave Resend’s daily emails for sign-in links, until its day starts over', async () => {
  const lateEvening = Date.parse('2026-12-30T23:00:00.000Z');
  const ask = (n: number, now: number) => limits.canSendMessage(`show-${n % 10}`, `client-${n}`, now);
  for (let n = 0; n < limits.EMAILED_MESSAGES_PER_DAY; n++) expect(await ask(n, lateEvening)).toEqual({ ok: true });
  expect(await limits.canSendMessage('another', 'someone', lateEvening)).toMatchObject({ ok: false, retryAfterSeconds: 3600 });
  expect(await limits.canSendMessage('another', 'someone', lateEvening + 3_600_000)).toEqual({ ok: true });
});

test('nobody’s address is kept, only a keyed hash of it', async () => {
  await makeShow('show');
  await send('show');
  const rows = await db.select().from(t.rateLimit);
  expect(rows).toHaveLength(3);
  expect(JSON.stringify(rows)).not.toMatch(/203\.0\.113\.7|lee@example\.com|Hello/);
});

test('when the mailer fails, the visitor hears that it wasn’t delivered', async () => {
  await makeShow('show');
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  mailerDoes(async () => {
    throw new Error('Resend: no such address ada@owner.example');
  });
  expect(await send('show')).toMatchObject({ status: 502, error: { code: 'delivery_failed' } });
  expect(log).toHaveBeenCalledOnce();
});

test('sent again while the first is still on its way, the visitor doesn’t hear that it failed', async () => {
  await makeShow('show');
  mailerDoes(async () => {
    throw new StillSending('Resend: still in progress');
  });
  expect(await send('show')).toMatchObject({ status: 504, error: { code: 'delivery_unconfirmed' } });
});

test('when the mailer is slow, the visitor has an answer in ten seconds, the email still goes, and sending again is the same message', async () => {
  await makeShow('show');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const names: string[] = [];
  mailerDoes(async (email, message) => {
    names.push(message.id);
    await new Promise((resolve) => setTimeout(resolve, 45_000));
    sent.push([email, message]);
  });
  const mailing = vi.waitFor(() => expect(names).toHaveLength(1));
  const answer = send('show');
  await mailing;
  await vi.advanceTimersByTimeAsync(10_000);
  expect(await answer).toMatchObject({ status: 504, error: { code: 'delivery_unconfirmed' } });
  expect(sent).toEqual([]);
  await vi.advanceTimersByTimeAsync(35_000);
  await Promise.all(background);
  expect(sent).toHaveLength(1);

  const again = send('show');
  await vi.waitFor(() => expect(names).toHaveLength(2));
  await vi.advanceTimersByTimeAsync(45_000);
  await again;
  expect(names[1]).toBe(names[0]);
  // Another message, or the same one to another owner, is one of its own.
  await db.update(t.show).set({ ownerId: 'grace' }).where(eq(t.show.id, 'show'));
  void send('show');
  await vi.waitFor(() => expect(names).toHaveLength(3));
  expect(names[2]).not.toBe(names[0]);
  await vi.advanceTimersByTimeAsync(45_000);
});
