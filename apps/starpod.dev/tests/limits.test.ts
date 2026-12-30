import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

import { hue, type Plan, type Show } from '../src/server/model';

let limits: typeof import('../src/server/limits');
let store: typeof import('../src/server/db/store');
let db: typeof import('../src/server/db').db;
let t: typeof import('../src/server/db/schema');
let platform: typeof import('../src/server/platform').platform;

const NOW = Date.parse('2026-12-18T12:00:00.000Z');
const MINUTE = 60_000;

/** Claims a show through its link `tok-<id>`, holding its domain lock as handOver does. */
const claim = async (id: string, ownerId: string) => {
  await store.takeLock('domain', id, 'claiming');
  return store.claimShow(`tok-${id}`, ownerId, 'claiming');
};

beforeAll(async () => {
  for (const key of ['VERCEL_TOKEN', 'POLAR_ACCESS_TOKEN', 'RESEND_API_KEY', 'BLOB_READ_WRITE_TOKEN']) delete process.env[key];
  process.env.TURSO_DATABASE_URL = ':memory:';
  process.env.STAFF_EMAILS = ' Staff@Starpod.dev , other@starpod.dev';
  ({ db } = await import('../src/server/db'));
  const { migrate } = await import('drizzle-orm/libsql/migrator');
  await migrate(db, { migrationsFolder: 'drizzle' });
  t = await import('../src/server/db/schema');
  store = await import('../src/server/db/store');
  limits = await import('../src/server/limits');
  ({ platform } = await import('../src/server/platform'));
});

beforeEach(async () => {
  await db.delete(t.deployment);
  await db.delete(t.show);
  await db.delete(t.user);
  await db.insert(t.user).values([
    { id: 'ada', name: 'Ada', email: 'ada@example.com' },
    { id: 'bot', name: 'Bot', email: 'bot@example.com' },
    { id: 'staff', name: 'Staff', email: 'staff@starpod.dev' }
  ]);
});

const ada = { id: 'ada', email: 'ada@example.com' };
const bot = { id: 'bot', email: 'bot@example.com' };
const staff = { id: 'staff', email: 'STAFF@starpod.dev' };

const paid: Plan = { state: 'active', subscriptionId: 'sub_1' };

async function makeShow(id: string, ownerId: string, plan: Plan = { state: 'trial' }): Promise<Show> {
  const show: Show = {
    id,
    ownerId,
    slug: id,
    feed: { url: 'https://example.com/feed.xml', title: 'Fixture', description: 'A show.', people: [], fingerprint: 'f' },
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
    claimToken: null,
    plan
  };
  await store.saveShow(show);
  await db.update(t.show).set({ createdBy: ownerId }).where(eq(t.show.id, id));
  return show;
}

let serial = 0;
/** `n` finished previews of the show, each started `minutesAgo`, counted for its owner unless paid or staff's. */
async function previews(showId: string, n: number, minutesAgo = 5, state: 'ready' | 'building' = 'ready', target = 'preview') {
  const show = (await store.getShow(showId))!;
  const countedFor = show.plan.state === 'active' || show.ownerId === 'staff' ? null : show.ownerId;
  const createdAt = new Date(NOW - minutesAgo * MINUTE);
  for (let i = 0; i < n; i++) {
    const id = `d${serial++}`;
    const payload = state === 'ready' ? { id, target, url: `https://${id}.example` } : { id, target, startedAt: createdAt.toISOString() };
    await db.insert(t.deployment).values({ id, showId, state, payload, countedFor, createdAt, updatedAt: createdAt });
  }
}

describe('trial shows', () => {
  test('an account may hold two, and a paid one does not count', async () => {
    await makeShow('one', 'ada');
    expect(await limits.canCreateShow(ada)).toEqual({ ok: true });
    await makeShow('paid', 'ada', paid);
    expect(await limits.canCreateShow(ada)).toEqual({ ok: true });
    await makeShow('two', 'ada');
    expect(await limits.canCreateShow(ada)).toEqual({
      ok: false,
      message: 'You can have 2 trial shows. Subscribe one to add another.',
      retryAfterSeconds: 0
    });
    // Another account's shows are its own.
    expect(await limits.canCreateShow(bot)).toEqual({ ok: true });
  });

  test('staff may hold any number', async () => {
    await makeShow('one', 'staff');
    await makeShow('two', 'staff');
    expect(await limits.canCreateShow(staff)).toEqual({ ok: true });
  });
});

test('an account may upload two hundred pictures a day, and staff any number', async () => {
  for (let n = 0; n < limits.IMAGES_PER_ACCOUNT_PER_DAY; n++) {
    expect(await limits.canStoreImage(ada, NOW)).toEqual({ ok: true });
  }
  expect(await limits.canStoreImage(ada, NOW)).toEqual({
    ok: false,
    message: 'You’ve uploaded 200 pictures today. Try again in about 24 hours.',
    retryAfterSeconds: 24 * 60 * 60
  });
  expect(await limits.canStoreImage(bot, NOW)).toEqual({ ok: true });
  expect(await limits.canStoreImage(staff, NOW)).toEqual({ ok: true });
  expect(await limits.canStoreImage(ada, NOW + 24 * 60 * MINUTE)).toEqual({ ok: true });
});

test('the Publish and upload routes answer 429 past the limit, and start and store nothing', async () => {
  vi.useFakeTimers({ toFake: ['Date'], now: NOW });
  const feed = '<rss><channel><title>Fixture</title><item><guid>ep-1</guid><title>One</title></item></channel></rss>';
  vi.stubGlobal('fetch', async () => new Response(feed));
  const put = vi.spyOn(platform.storage, 'putImage');
  const build = vi.spyOn(platform.hosting, 'deploy');
  try {
    const { POST: publish } = await import('../src/pages/api/shows/[id]/publish');
    const { POST: upload } = await import('../src/pages/api/shows/[id]/photo');
    const show = await makeShow('routes', 'ada', paid);
    // A site needs a host before it can be built.
    show.draft.people = [{ id: 'ada', name: 'Ada', bio: 'Hosts.', photo: null, hosting: {}, exceptions: {} }];
    await store.saveShow(show);
    const url = new URL('https://studio.example/api');
    const send = (route: typeof publish, body: BodyInit, headers?: HeadersInit, id = show.id) =>
      route({
        params: { id },
        url,
        request: new Request(url, { method: 'POST', body, headers }),
        locals: { signedIn: { user: ada } }
      } as unknown as Parameters<typeof publish>[0]) as Promise<Response>;

    await previews('routes', limits.BUILDS_BEFORE_NO_PUBLISH, 5, 'ready', 'production');
    const refused = await send(publish, JSON.stringify(show.draft), { 'content-type': 'application/json' });
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(build).not.toHaveBeenCalled();
    expect((await store.deploymentsOf('routes')).filter((d) => d.state === 'building')).toEqual([]);

    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    const form = new FormData();
    form.set('photo', new File([png], 'ada.png', { type: 'image/png' }));
    const day = NOW + 2 * 24 * 60 * MINUTE;
    vi.setSystemTime(day);
    for (let n = 0; n < limits.IMAGES_PER_ACCOUNT_PER_DAY; n++) await limits.canStoreImage(ada, day);
    expect((await send(upload, form)).status).toBe(429);
    expect(put).not.toHaveBeenCalled();

    // Deleting a show and making another starts no new day of uploads.
    await makeShow('replaced', 'ada');
    expect(await store.markDeleted('replaced', 'ada')).toBe(true);
    const next = await makeShow('replacement', 'ada');
    expect((await send(upload, form, undefined, next.id)).status).toBe(429);
    expect(put).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    put.mockRestore();
    build.mockRestore();
  }
});

describe('deleted shows', () => {
  const HOUR = 60 * MINUTE;
  /** Shows `ownerId` created, each deleted so many hours ago, whose rows are still there. */
  async function deleted(ownerId: string, ...hoursAgo: number[]) {
    for (const ago of hoursAgo) {
      const { id } = await makeShow(`gone-${serial++}`, ownerId);
      await db.update(t.show).set({ deletingAt: new Date(NOW - ago * HOUR) }).where(eq(t.show.id, id));
    }
  }

  test('a trial can be replaced ten times, and the write itself refuses the next', async () => {
    const show = await makeShow('mold', 'bot');
    const add = (i: number) => limits.addShow(ada, { ...show, id: `ada-${i}`, slug: `ada-${i}`, ownerId: 'ada' });
    for (let i = 0; i < 10; i++) {
      expect(await add(i)).toEqual({ ok: true });
      expect(await store.markDeleted(`ada-${i}`, 'ada')).toBe(true);
    }
    expect(await add(10)).toMatchObject({ ok: false, message: '10 shows you made are still being deleted. Try again in about 26 hours.' });
    expect(await store.getShow('ada-10')).toBeUndefined();
    expect(await limits.canCreateShow(bot)).toEqual({ ok: true });
  });

  test('the wait is for as many rows as have to go, and not for one that is stuck', async () => {
    await deleted('ada', 2, 3, 20, 4, 5, 10, 6, 7, 8, 9);
    expect(await limits.canCreateShow(ada, NOW)).toMatchObject({ ok: false, retryAfterSeconds: 6 * 60 * 60 });
    await deleted('ada', 1);
    expect(await limits.canCreateShow(ada, NOW)).toMatchObject({ ok: false, retryAfterSeconds: 16 * 60 * 60 });
    await deleted('ada', 40);
    expect(await limits.canCreateShow(ada, NOW)).toMatchObject({ ok: false, retryAfterSeconds: 17 * 60 * 60 });
    await deleted('bot', ...Array.from({ length: 10 }, () => 40));
    expect(await limits.canCreateShow(bot, NOW)).toMatchObject({ ok: false, retryAfterSeconds: 60 * 60 });
  });

  test('one that was claimed and then deleted counts for who made it, and staff’s don’t count', async () => {
    await deleted('ada', ...Array.from({ length: 10 }, () => 1));
    await db.update(t.show).set({ ownerId: 'bot' });
    expect(await limits.canCreateShow(ada, NOW)).toMatchObject({ ok: false });
    expect(await limits.canCreateShow(bot, NOW)).toEqual({ ok: true });
    await deleted('staff', ...Array.from({ length: 10 }, () => 1));
    expect(await limits.canCreateShow(staff, NOW)).toEqual({ ok: true });
  });
});

describe('updates from the feed', () => {
  test('ten production builds in a day, whatever started them, and previews don’t count', async () => {
    const show = await makeShow('live', 'ada', paid);
    await previews('live', 15);
    await previews('live', 1, 25 * 60, 'ready', 'production');
    await previews('live', 1, 23 * 60, 'ready', 'production');
    await previews('live', 8, 5, 'ready', 'production');
    expect(await limits.canUpdate(ada, show, NOW)).toEqual({ ok: true });
    await previews('live', 1, 5, 'ready', 'production');
    expect(await limits.canUpdate(ada, show, NOW)).toEqual({
      ok: false,
      message: 'Your site has been built 10 times today. Try again in about 60 minutes. New episodes still appear on their own.',
      retryAfterSeconds: 60 * 60
    });
    expect(await limits.canUpdate(staff, show, NOW)).toEqual({ ok: true });
    // Publish may go past ten: it waits until fewer than ten are left, not for the first to pass.
    await previews('live', 2, 5, 'ready', 'production');
    expect(await limits.canUpdate(ada, show, NOW)).toMatchObject({ ok: false, retryAfterSeconds: (24 * 60 - 5) * 60 });
    // Another show has its own.
    expect(await limits.canUpdate(ada, await makeShow('second', 'ada', paid), NOW)).toEqual({ ok: true });
  });

  test('Publish stops only at a hundred in a day, on that show alone', async () => {
    const show = await makeShow('live', 'ada', paid);
    await previews('live', limits.BUILDS_BEFORE_NO_PUBLISH - 1, 5, 'ready', 'production');
    expect(await limits.underPublishCap(ada, show, NOW)).toEqual({ ok: true });
    await previews('live', 1, 23 * 60, 'ready', 'production');
    expect(await limits.underPublishCap(ada, show, NOW)).toEqual({
      ok: false,
      message: 'Your site has been built 100 times today. Try again in about 60 minutes. New episodes still appear on their own.',
      retryAfterSeconds: 60 * 60
    });
    expect(await limits.underPublishCap(staff, show, NOW)).toEqual({ ok: true });
    expect(await limits.underPublishCap(ada, await makeShow('second', 'ada', paid), NOW)).toEqual({ ok: true });
  });

  test('one waits for a build under way, but not for one that finished with nobody watching', async () => {
    const status = vi.spyOn(platform.hosting, 'deploymentStatus').mockResolvedValue({ state: 'building' });
    const show = await makeShow('busy', 'ada', paid);
    await previews('busy', 1, 1, 'building', 'production');
    expect(await limits.canUpdate(ada, show, NOW)).toMatchObject({ ok: false, message: expect.stringContaining('already being built') });
    status.mockResolvedValue({ state: 'ready', url: 'https://done.example' });
    expect(await limits.canUpdate(ada, show, NOW)).toEqual({ ok: true });
    status.mockRestore();
  });
});

describe('previews', () => {
  test('a show builds one at a time, paid or not', async () => {
    const status = vi.spyOn(platform.hosting, 'deploymentStatus').mockResolvedValue({ state: 'building' });
    const trial = await makeShow('trial', 'ada');
    const live = await makeShow('live', 'ada', paid);
    await previews('trial', 1, 1, 'building');
    await previews('live', 1, 1, 'building');
    for (const show of [trial, live]) {
      const verdict = await limits.canPreview(ada, show, NOW);
      expect(verdict).toMatchObject({ ok: false, message: expect.stringContaining('still building') });
    }
    // A production build doesn't hold the next preview.
    const other = await makeShow('other', 'ada', paid);
    await previews('other', 1, 1, 'building', 'production');
    expect(await limits.canPreview(ada, other, NOW)).toEqual({ ok: true });
    // Nor does a preview that has finished with nobody watching.
    status.mockResolvedValue({ state: 'ready', url: 'https://done.example' });
    expect(await limits.canPreview(ada, live, NOW)).toEqual({ ok: true });
    status.mockRestore();
  });

  test('a preview stuck building for ten minutes no longer blocks', async () => {
    const show = await makeShow('stuck', 'ada');
    await previews('stuck', 1, 11, 'building');
    expect(await limits.canPreview(ada, show, NOW)).toEqual({ ok: true });
  });

  test('a trial show gets twenty previews a day', async () => {
    const show = await makeShow('daily', 'ada');
    // Spread over the day, so the hourly account limit stays clear.
    await previews('daily', 9, 23 * 60);
    await previews('daily', 10, 3 * 60);
    expect(await limits.canPreview(ada, show, NOW)).toEqual({ ok: true });
    await previews('daily', 1, 2 * 60);
    expect(await limits.canPreview(ada, show, NOW)).toEqual({
      ok: false,
      message: 'This show has had 20 previews today. Try again in about 60 minutes, or subscribe for unlimited previews.',
      retryAfterSeconds: 60 * 60
    });
    // A day on, the oldest drop out.
    expect(await limits.canPreview(ada, show, NOW + 61 * MINUTE)).toEqual({ ok: true });
  });

  test('an account gets ten trial previews an hour across its shows', async () => {
    const a = await makeShow('a', 'ada');
    await makeShow('b', 'ada');
    await previews('a', 4, 50);
    await previews('b', 5, 10);
    // Previews more than an hour ago, and of a paid show, don't count.
    await previews('a', 5, 61);
    await makeShow('paid', 'ada', paid);
    await previews('paid', 5, 10);
    expect(await limits.canPreview(ada, a, NOW)).toEqual({ ok: true });
    await previews('b', 1, 20);
    expect(await limits.canPreview(ada, a, NOW)).toEqual({
      ok: false,
      message: 'You’ve built 10 previews in the last hour. Try again in about 10 minutes.',
      retryAfterSeconds: 10 * 60
    });
  });

  test('a paid show skips the counts', async () => {
    const show = await makeShow('paid', 'ada', paid);
    await previews('paid', 30, 5);
    expect(await limits.canPreview(ada, show, NOW)).toEqual({ ok: true });
  });

  test('staff skip everything, one at a time included', async () => {
    const show = await makeShow('staff-show', 'staff');
    await previews('staff-show', 30, 5);
    await previews('staff-show', 1, 1, 'building');
    expect(await limits.canPreview(staff, show, NOW)).toEqual({ ok: true });
  });

  test('of requests all at once, only as many as the limit get through', async () => {
    const show = await makeShow('burst', 'ada');
    const started = await Promise.all(Array.from({ length: 25 }, () => limits.startPreview(ada, show, NOW)));
    expect(started.filter((s) => s.ok)).toHaveLength(1);

    const added = await Promise.all(
      Array.from({ length: 10 }, (_, i) => limits.addShow(bot, { ...show, id: `bot-${i}`, slug: `bot-${i}`, ownerId: 'bot' }))
    );
    expect(added.filter((a) => a.ok)).toHaveLength(2);
  });

  test('handing shows over gives an account nothing back', async () => {
    await makeShow('given-a', 'bot');
    await makeShow('given-b', 'bot');
    await previews('given-a', 10, 5);
    for (const id of ['given-a', 'given-b']) {
      await store.setClaimToken(id, 'bot', `tok-${id}`);
      expect(await claim(id, 'ada')).toBeDefined();
    }
    expect(await limits.canCreateShow(bot)).toMatchObject({ ok: false });
    expect(await limits.canPreview(bot, await makeShow('next', 'bot'), NOW)).toMatchObject({ ok: false });
    // Whoever claimed them starts with nothing counted.
    expect(await limits.canCreateShow(ada)).toEqual({ ok: true });
    expect(await limits.canPreview(ada, (await store.getShow('given-a'))!, NOW)).toEqual({ ok: true });
  });

  test('a site staff built leaves its host every preview', async () => {
    const show = await makeShow('demo', 'staff');
    for (let i = 0; i < 25; i++) expect(await limits.startPreview(staff, show, NOW)).toMatchObject({ ok: true });
    await db.update(t.deployment).set({ state: 'error', payload: { id: 'x', target: 'preview', message: 'm' } });
    await store.setClaimToken('demo', 'staff', 'tok-demo');
    const claimed = (await claim('demo', 'ada'))!;
    expect(await limits.startPreview(ada, claimed, NOW)).toMatchObject({ ok: true });
  });

  test('a preview counts from its start, under the host’s ID too', async () => {
    const show = await makeShow('swap', 'ada');
    const started = await limits.startPreview(ada, show, NOW);
    if (!started.ok) throw new Error(started.message);
    const record = () =>
      store.recordSubmitted('swap', started.reserved, { state: 'building', id: 'dpl_1', target: 'preview', startedAt: new Date(NOW).toISOString() });
    expect(await record()).toBe(true);
    // As the lookup of a lost answer may have done already.
    expect(await record()).toBe(true);
    expect(await store.getDeployment(started.reserved)).toBeUndefined();
    expect(await store.countPreviews({ countedFor: 'ada', since: new Date(NOW - 1) })).toEqual({ count: 1, oldest: new Date(NOW) });
  });

  test('a preview the former owner sent before a claim never becomes the new owner’s, and still counts', async () => {
    const show = await makeShow('midway', 'bot');
    const started = await limits.startPreview(bot, show, NOW);
    if (!started.ok) throw new Error(started.message);
    await store.setClaimToken('midway', 'bot', 'tok-midway');
    expect(await claim('midway', 'ada')).toBeDefined();
    // However many answers settle it, and after its failure is saved again.
    const late = { state: 'building', id: 'dpl_late', target: 'preview', startedAt: new Date(NOW).toISOString() } as const;
    expect(await store.recordSubmitted('midway', started.reserved, late)).toBe(false);
    expect(await store.recordSubmitted('midway', started.reserved, late)).toBe(false);
    await store.moveDeployment(started.reserved, 'error', { state: 'error', id: started.reserved, target: 'preview', message: 'm' });
    expect(await store.recordSubmitted('midway', started.reserved, late)).toBe(false);
    expect(await store.getDeployment('dpl_late')).toBeUndefined();
    expect(await store.getDeployment(started.reserved)).toMatchObject({ state: 'error' });
    expect((await store.countPreviews({ countedFor: 'bot', since: new Date(NOW - 1) })).count).toBe(1);
    expect(await limits.canPreview(ada, (await store.getShow('midway'))!, NOW)).toEqual({ ok: true });
  });

  test('a subscription that starts during the request lifts the limits for it', async () => {
    const stale = await makeShow('upgraded', 'ada');
    await previews('upgraded', limits.PREVIEWS_PER_SHOW_PER_DAY, 120);
    expect(await limits.startPreview(ada, stale, NOW)).toMatchObject({ ok: false });
    await store.changePlan('upgraded', () => ({ state: 'active', subscriptionId: 'sub_up' }));
    expect(await limits.startPreview(ada, stale, NOW)).toMatchObject({ ok: true });
  });

  test('a build followed under its first ID is found under the host’s', async () => {
    const show = await makeShow('followed', 'ada');
    const started = await limits.startPreview(ada, show, NOW);
    if (!started.ok) throw new Error(started.message);
    await store.recordSubmitted('followed', started.reserved, { state: 'building', id: 'dpl_new', target: 'preview', startedAt: new Date(NOW).toISOString() });
    const { GET } = await import('../src/pages/api/shows/[id]/deployments/[deploymentId]');
    const ask = (deploymentId: string) =>
      GET({ params: { id: 'followed', deploymentId }, locals: { signedIn: { user: ada } } } as never) as Promise<Response>;
    const status = vi.spyOn(platform.hosting, 'deploymentStatus').mockResolvedValue({ state: 'building' });
    expect(await (await ask(started.reserved)).json()).toMatchObject({ id: 'dpl_new', state: 'building' });
    // Its own build still, once it has been saved again and a newer one is out.
    await store.moveDeployment('dpl_new', 'building', { state: 'building', id: 'dpl_new', target: 'preview', startedAt: new Date(NOW).toISOString() });
    await store.saveDeployment('followed', { state: 'building', id: 'dpl_newer', target: 'preview', startedAt: new Date(NOW + 1).toISOString() });
    expect(await (await ask(started.reserved)).json()).toMatchObject({ id: 'dpl_new' });
    expect((await ask('dpl_other')).status).toBe(404);
    status.mockRestore();
  });

  test('a preview whose show is claimed while it is sent answers as no longer theirs', async () => {
    const show = await makeShow('sending', 'bot');
    const started = await limits.startPreview(bot, show, NOW);
    if (!started.ok) throw new Error(started.message);
    await store.setClaimToken('sending', 'bot', 'tok-sending');
    const { deployPreview } = await import('../src/server/publish');
    const feed = await import('../src/server/feed');
    const read = vi.spyOn(feed, 'readEpisodes').mockResolvedValue({ episodes: [], fingerprint: 'f' } as never);
    const files = vi.spyOn(await import('../src/server/site/files'), 'siteFiles').mockReturnValue([]);
    const deploy = vi.spyOn(platform.hosting, 'deploy').mockImplementation(async () => {
      await claim('sending', 'ada');
      return { id: 'dpl_sending', url: 'https://sending.example' };
    });
    const { build } = await import('../src/server/http');
    const response = await build(() => deployPreview(show, show.draft, started.reserved));
    expect(response.status).toBe(404);
    expect(await store.deploymentsOf('sending')).toMatchObject([{ id: started.reserved, state: 'error' }]);
    deploy.mockRestore();
    files.mockRestore();
    read.mockRestore();
  });

  test('a preview whose answer was lost holds the next until the host is asked', async () => {
    const show = { ...(await makeShow('unsure', 'ada')), projectId: 'prj_unsure' };
    await store.updateShow('unsure', { projectId: 'prj_unsure' });
    const now = Date.now();
    const started = await limits.startPreview(ada, show, now - 3 * MINUTE);
    if (!started.ok) throw new Error(started.message);
    const { deployPreview } = await import('../src/server/publish');
    const feed = await import('../src/server/feed');
    const read = vi.spyOn(feed, 'readEpisodes').mockResolvedValue({ episodes: [], fingerprint: 'f' } as never);
    const files = vi.spyOn(await import('../src/server/site/files'), 'siteFiles').mockReturnValue([]);
    const deploy = vi.spyOn(platform.hosting, 'deploy').mockRejectedValue(new Error('socket hang up'));
    await expect(deployPreview(show, show.draft, started.reserved)).rejects.toThrow('socket hang up');
    expect(await store.deploymentsOf('unsure')).toMatchObject([{ id: started.reserved, state: 'building' }]);
    expect(await limits.startPreview(ada, show, now)).toMatchObject({ ok: false });
    // The host took it after all: found under the reservation, and followed.
    const find = vi.spyOn(platform.hosting, 'findDeployment').mockResolvedValue({ id: 'dpl_unsure' });
    const status = vi.spyOn(platform.hosting, 'deploymentStatus').mockResolvedValue({ state: 'building' });
    expect(await limits.canPreview(ada, show, now)).toMatchObject({ ok: false });
    expect(await store.getDeployment('dpl_unsure')).toMatchObject({ state: 'building' });
    for (const spy of [deploy, files, read, find, status]) spy.mockRestore();
  });

  test('a preview the host never took frees the next once it is stale', async () => {
    const show = { ...(await makeShow('refused', 'ada')), projectId: 'prj_refused' };
    await store.updateShow('refused', { projectId: 'prj_refused' });
    const now = Date.now();
    const started = await limits.startPreview(ada, show, now - 3 * MINUTE);
    if (!started.ok) throw new Error(started.message);
    const { deployPreview } = await import('../src/server/publish');
    const feed = await import('../src/server/feed');
    const read = vi.spyOn(feed, 'readEpisodes').mockResolvedValue({ episodes: [], fingerprint: 'f' } as never);
    const files = vi.spyOn(await import('../src/server/site/files'), 'siteFiles').mockReturnValue([]);
    const deploy = vi.spyOn(platform.hosting, 'deploy').mockRejectedValue(new Error('refused'));
    await expect(deployPreview(show, show.draft, started.reserved)).rejects.toThrow('refused');
    const find = vi.spyOn(platform.hosting, 'findDeployment').mockResolvedValue(null);
    expect(await limits.canPreview(ada, show, now)).toMatchObject({ ok: false });
    expect(await limits.canPreview(ada, show, now + limits.PREVIEW_STALE_MS)).toEqual({ ok: true });
    // Still counted: the host may have built it.
    expect((await store.countPreviews({ countedFor: 'ada', since: new Date(now - 4 * MINUTE) })).count).toBe(1);
    for (const spy of [deploy, files, read, find]) spy.mockRestore();
  });

  test('a preview the host turned down frees the next at once', async () => {
    const show = { ...(await makeShow('turned-down', 'ada')), projectId: 'prj_turned_down' };
    await store.updateShow('turned-down', { projectId: 'prj_turned_down' });
    const now = Date.now();
    const started = await limits.startPreview(ada, show, now - 3 * MINUTE);
    if (!started.ok) throw new Error(started.message);
    const { deployPreview } = await import('../src/server/publish');
    const feed = await import('../src/server/feed');
    const read = vi.spyOn(feed, 'readEpisodes').mockResolvedValue({ episodes: [], fingerprint: 'f' } as never);
    const files = vi.spyOn(await import('../src/server/site/files'), 'siteFiles').mockReturnValue([]);
    const refusal = Object.assign(new Error('bad files'), { statusCode: 400 });
    const deploy = vi.spyOn(platform.hosting, 'deploy').mockRejectedValue(refusal);
    await expect(deployPreview(show, show.draft, started.reserved)).rejects.toThrow('bad files');
    expect(await store.deploymentsOf('turned-down')).toMatchObject([{ id: started.reserved, state: 'error' }]);
    expect(await limits.canPreview(ada, show, now)).toEqual({ ok: true });
    for (const spy of [deploy, files, read]) spy.mockRestore();
  });

  test('a finished preview whose answer was lost doesn’t hold up the next', async () => {
    const show = { ...(await makeShow('lost', 'ada')), projectId: 'prj_lost' };
    await store.updateShow('lost', { projectId: 'prj_lost' });
    const now = Date.now();
    const started = await limits.startPreview(ada, show, now - 3 * MINUTE);
    if (!started.ok) throw new Error(started.message);
    const find = vi.spyOn(platform.hosting, 'findDeployment').mockResolvedValue({ id: 'dpl_lost' });
    const status = vi.spyOn(platform.hosting, 'deploymentStatus').mockResolvedValue({ state: 'ready', url: 'https://lost.example' });
    expect(await limits.canPreview(ada, show, now)).toEqual({ ok: true });
    expect(await store.getDeployment('dpl_lost')).toMatchObject({ state: 'ready' });
    find.mockRestore();
    status.mockRestore();
  });

  describe('site-wide', () => {
    beforeEach(async () => {
      // 200 trial previews in the last hour, ten from each of twenty accounts.
      const owners = Array.from({ length: 20 }, (_, i) => ({ id: `u${i}`, name: `U${i}`, email: `u${i}@example.com` }));
      await db.insert(t.user).values(owners);
      for (const { id } of owners) {
        await makeShow(`show-${id}`, id);
        await previews(`show-${id}`, 10, 30);
      }
    });

    test('the circuit breaker stops a new trial preview', async () => {
      const show = await makeShow('fresh', 'ada');
      expect(await limits.canPreview(ada, show, NOW)).toEqual({
        ok: false,
        message: 'Lots of sites are building right now. Try again in a few minutes.',
        retryAfterSeconds: 300
      });
      // Paid shows and staff build on.
      expect(await limits.canPreview(ada, await makeShow('paid', 'ada', paid), NOW)).toEqual({ ok: true });
      expect(await limits.canPreview(staff, await makeShow('staff-show', 'staff'), NOW)).toEqual({ ok: true });
    });

    test('an account over its own limit hears that first', async () => {
      const show = await makeShow('show-u0b', 'u0');
      const verdict = await limits.canPreview({ id: 'u0', email: 'u0@example.com' }, show, NOW);
      expect(verdict).toMatchObject({ ok: false, message: expect.stringContaining('10 previews in the last hour') });
    });
  });
});
