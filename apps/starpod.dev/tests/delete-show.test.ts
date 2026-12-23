import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import type { Vercel } from '@vercel/sdk';
import type { APIContext } from 'astro';
import { eq } from 'drizzle-orm';
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

import { hue, type Show } from '../src/server/model';
import { vercelHosting } from '../src/server/platform/vercel-hosting';

// Deleting a show, on the fake platform and a scratch database.
const migrations = resolve('drizzle');
let store: typeof import('../src/server/db/store');
let db: typeof import('../src/server/db').db;
let t: typeof import('../src/server/db/schema');
let deletion: typeof import('../src/server/delete-show');
let photos: typeof import('../src/server/photos');
let publish: typeof import('../src/server/publish');
let limits: typeof import('../src/server/limits');
let domains: typeof import('../src/server/domains');
let billing: typeof import('../src/server/billing');
let onboarding: typeof import('../src/server/onboarding');
let platform: typeof import('../src/server/platform').platform;
let fakeControls: typeof import('../src/server/platform').fakeControls;

const xml = '<rss><channel><title>Fixture</title><item><guid>ep-1</guid><title>One</title></item></channel></rss>';
/** Runs while a feed is being read. */
let whileReading: (() => Promise<unknown>) | undefined;

beforeAll(async () => {
  for (const key of ['VERCEL_TOKEN', 'POLAR_ACCESS_TOKEN', 'RESEND_API_KEY', 'BLOB_READ_WRITE_TOKEN']) delete process.env[key];
  process.chdir(mkdtempSync(join(tmpdir(), 'starpod-delete-')));
  process.env.TURSO_DATABASE_URL = 'file:test.db';
  process.env.CRON_SECRET = 'cron-secret';
  const upload = globalThis.fetch;
  vi.stubGlobal('fetch', async (input: string | URL | Request) => {
    if (String(input).startsWith('data:')) return upload(input);
    await whileReading?.();
    return new Response(xml);
  });
  ({ db } = await import('../src/server/db'));
  await (await import('drizzle-orm/libsql/migrator')).migrate(db, { migrationsFolder: migrations });
  t = await import('../src/server/db/schema');
  await db.insert(t.user).values([
    { id: 'u1', name: 'Ada', email: 'ada@example.com' },
    { id: 'u2', name: 'Grace', email: 'grace@example.com' }
  ]);
  store = await import('../src/server/db/store');
  deletion = await import('../src/server/delete-show');
  photos = await import('../src/server/photos');
  publish = await import('../src/server/publish');
  limits = await import('../src/server/limits');
  domains = await import('../src/server/domains');
  billing = await import('../src/server/billing');
  onboarding = await import('../src/server/onboarding');
  ({ platform, fakeControls } = await import('../src/server/platform'));
});

const NOW = Date.parse('2026-12-22T12:00:00.000Z');
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const pass = (ms: number) => vi.setSystemTime(Date.now() + ms);
const ada = { id: 'u1', email: 'ada@example.com' };

let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(async () => {
  whileReading = undefined;
  vi.restoreAllMocks();
  vi.useRealTimers();
  await db.delete(t.deployment);
  await db.delete(t.domain);
  await db.delete(t.show);
});

const person = (id: string, photo: string | null) => ({ id, name: id, bio: '', photo, hosting: {}, exceptions: {} });
const settings = (...pictures: string[]): Show['draft'] => ({
  blurb: 'b',
  description: 'd',
  people: [person('ada', null), ...pictures.map((url, i) => person(`p${i}`, url))],
  sponsors: [],
  platforms: {},
  rssFeed: 'https://example.com/feed.xml',
  theme: { accent: hue(292), mode: 'system' },
  analytics: true
});
const active = { state: 'active' as const, subscriptionId: 'sub_1' };
const canceled = { state: 'canceled' as const, subscriptionId: 'sub_1' };

async function makeShow(id: string, change: Partial<Show> = {}): Promise<Show> {
  const show: Show = {
    id,
    ownerId: 'u1',
    slug: id,
    feed: { url: 'https://example.com/feed.xml', title: 'Fixture', description: '', people: [], fingerprint: 'g:1' },
    draft: settings(),
    published: null,
    publication: null,
    projectId: null,
    claimToken: null,
    plan: { state: 'trial' },
    ...change
  };
  await store.saveShow(show);
  await db.update(t.show).set({ createdBy: show.ownerId }).where(eq(t.show.id, id));
  return show;
}
const now = async (id: string) => (await store.getShow(id))!;
let serial = 0;
/** Uploads a picture of its own bytes, as storage has it. */
const upload = (showId: string, kind: 'photo' | 'logo' = 'photo') =>
  photos.storeImage(showId, kind, { extension: 'png', contentType: 'image/png' }, new TextEncoder().encode(`picture ${serial++}`));
/** A day on, no limit counts the deleted show's previews, and the hourly pass lets go of its address. */
const dayLater = async () => {
  pass(DAY + MINUTE);
  await deletion.finishDeletions();
};
async function previews(id: string, what?: Show['draft']) {
  const show = await now(id);
  const started = await limits.startPreview(ada, show, Date.now());
  if (!started.ok) throw new Error(started.message);
  const { id: deployment } = await publish.deployPreview(show, what ?? show.draft, started.reserved);
  pass(5000);
  await publish.refreshDeployment(deployment);
  return deployment;
}
async function publishes(id: string, what: Show['draft']) {
  const { id: deployment } = await publish.deploy(await now(id), what);
  pass(5000);
  await publish.refreshDeployment(deployment);
  return deployment;
}

/** A show with one of everything: a project with builds, a domain and its twin, a photo and a logo. */
async function fullShow(id: string) {
  await makeShow(id);
  await previews(id);
  await upload(id);
  await upload(id, 'logo');
  const connected = await domains.connectDomain(await now(id), `${id}.com`);
  if (!connected.ok) throw new Error(connected.message);
  return now(id);
}
/** The IDs of the builds the fake host has for a project. */
const buildsOf = (projectId: string) => {
  const { deployments } = JSON.parse(readFileSync('.data/fake-hosting.json', 'utf8')) as {
    deployments: Record<string, { projectId: string }>;
  };
  return Object.keys(deployments).filter((id) => deployments[id].projectId === projectId);
};
/** What is left of a show anywhere, under the project it had. */
async function leftOf(show: Show) {
  const { projectId } = show;
  return {
    builds: buildsOf(projectId!).length,
    bindings: (await platform.hosting.listDomains(projectId!)).length,
    images: (await photos.imagesOf(show.id)).length,
    domains: (await store.domainsOf(show.id)).length,
    seen: Boolean(await store.getShow(show.id))
  };
}
const nothing = { builds: 0, bindings: 0, images: 0, domains: 0, seen: false };

describe('deleting a show', () => {
  test('removes its domains, project, pictures and records, and nobody else’s', async () => {
    const [mine, other] = [await fullShow('mine'), await fullShow('other')];
    const before = await leftOf(other);
    expect(before).toEqual({ builds: 1, bindings: 2, images: 2, domains: 1, seen: true });
    expect(await deletion.deleteForOwner(mine)).toBe(true);
    expect(await leftOf(mine)).toEqual(nothing);
    expect(await leftOf(other)).toEqual(before);
    expect((await store.showsOf('u1')).map((s) => s.id)).toEqual(['other']);
    // Its domain is free again at once, and its address a day later. The new project is not the old one.
    await makeShow('second');
    expect(await domains.connectDomain(await now('second'), 'mine.com')).toMatchObject({ ok: true });
    expect(await onboarding.slugAvailable('mine')).toBe(false);
    await dayLater();
    expect(await onboarding.slugAvailable('mine')).toBe(true);
    await makeShow('third', { slug: 'mine' });
    expect(await publish.projectOf(await now('third'))).not.toBe(mine.projectId);
    expect(logged).not.toHaveBeenCalled();
  });

  test.each([
    ['deleting the project', () => vi.spyOn(platform.hosting, 'deleteProject')],
    ['listing the pictures', () => vi.spyOn(platform.storage, 'listImages')],
    ['deleting the pictures', () => vi.spyOn(platform.storage, 'deleteImages')]
  ])('one that stops at %s is hidden at once, and finished by the hourly pass', async (_step, spy) => {
    const show = await fullShow('halfway');
    spy().mockRejectedValueOnce(new Error('down'));
    expect(await deletion.deleteForOwner(show)).toBe(true);
    expect(logged).toHaveBeenCalled();
    expect(await store.getShow('halfway')).toBeUndefined();
    await deletion.finishDeletions();
    expect(await leftOf(show)).toEqual(nothing);
  });

  test('a project that can’t be deleted keeps its address, but not the owner’s own domain', async () => {
    const show = await fullShow('refused');
    vi.spyOn(platform.hosting, 'deleteProject').mockRejectedValue(new Error('linked to a repository'));
    await deletion.deleteForOwner(show);
    await deletion.finishDeletions();
    expect(await onboarding.slugAvailable('refused')).toBe(false);
    await makeShow('fresh');
    expect(await domains.connectDomain(await now('fresh'), 'refused.com')).toMatchObject({ ok: true });
  });

  test('one that stalled looking its project up can’t delete the next show’s at the address', async () => {
    const show = await makeShow('reused');
    const deleteProject = vi.fn();
    const getProject = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error('Not found'), { statusCode: 404 }))
      .mockImplementationOnce(async () => {
        pass(3 * MINUTE);
        await deletion.finishDeletions();
        expect(await onboarding.slugAvailable('reused')).toBe(true);
        await makeShow('next', { slug: 'reused', ownerId: 'u2' });
        return { id: 'prj_next', name: 'starpod-reused', createdAt: Date.now() };
      });
    const real = vercelHosting({ projects: { getProject, deleteProject } } as unknown as Vercel, 'team_1', 'sites.example');
    vi.spyOn(platform.hosting, 'deleteProject').mockImplementation(real.deleteProject);
    await deletion.deleteForOwner(show);
    expect(deleteProject).not.toHaveBeenCalled();
    expect(await store.getShow('next')).toBeDefined();
  });

  test('a crash after everything but the records went is finished too', async () => {
    const show = await fullShow('nearly');
    await store.markDeleted('nearly', 'u1');
    await platform.hosting.deleteProject({ ...show, createdAt: new Date() }, async () => {});
    await platform.storage.deleteImages(await photos.imagesOf('nearly'));
    await deletion.finishDeletions();
    expect(await leftOf(show)).toEqual(nothing);
  });

  test('running it again leaves a new show at the same address alone', async () => {
    const show = await fullShow('again');
    await deletion.deleteForOwner(show);
    await dayLater();
    await makeShow('successor', { slug: 'again' });
    await previews('successor');
    const successor = await now('successor');
    await deletion.deleteShow('again');
    await deletion.deleteShow('again');
    await deletion.finishDeletions();
    expect(await leftOf(successor)).toMatchObject({ builds: 1, seen: true });
  });

  test('does nothing to a show its owner has not deleted', async () => {
    const show = await fullShow('kept');
    const before = await leftOf(show);
    await deletion.deleteShow('kept');
    await deletion.finishDeletions();
    expect(await leftOf(show)).toEqual(before);
  });

  test.each(['active', 'past_due'] as const)('is refused while a subscription is %s', async (state) => {
    const show = await makeShow('paid', { plan: { state, subscriptionId: 'sub_1' } });
    expect(await deletion.deleteForOwner(show)).toBe(false);
    expect(await store.getShow('paid')).toEqual(show);
  });

  test('a show whose plan has ended is deleted, its offline page with it', async () => {
    await makeShow('ended', { plan: active });
    await publishes('ended', settings());
    await store.updateShow('ended', { plan: canceled });
    await publish.syncWithPlan('ended');
    const show = await now('ended');
    expect(await deletion.deleteForOwner(show)).toBe(true);
    expect(await leftOf(show)).toEqual(nothing);
    // The offline page's build is not asked after any more.
    pass(60 * MINUTE);
    await publish.refreshBuildingDeployments();
    expect(logged).not.toHaveBeenCalled();
  });

  test('a paused show is not deleted, since its subscription can resume, until that ends', async () => {
    const event = (type: 'paused' | 'ended') => ({
      showId: 'paused',
      ownerId: 'u1',
      subscriptionId: 'sub_1',
      changes: [{ type, subscriptionId: 'sub_1', at: 1 }]
    });
    await makeShow('paused', { plan: active });
    const site = await publishes('paused', settings());
    await billing.handleBillingEvent(event('paused'));
    await billing.syncAfterBilling('paused');
    pass(60 * MINUTE);
    await publish.refreshBuildingDeployments();
    const show = await now('paused');
    expect(show.plan.state).toBe('paused');
    expect(await deletion.deleteForOwner(show)).toBe(false);
    await deletion.finishDeletions();
    expect(await now('paused')).toEqual(show);
    expect(buildsOf(show.projectId!)).toContain(site);

    await billing.handleBillingEvent(event('ended'));
    expect(await deletion.deleteForOwner(show)).toBe(true);
    expect(await leftOf(show)).toEqual(nothing);
  });

  test('a site still going offline after its plan ended is waited for, then deleted with the show', async () => {
    await makeShow('leaving', { plan: active });
    await publishes('leaving', settings());
    await store.updateShow('leaving', { plan: canceled });
    const show = await now('leaving');
    // Polar was answered already; the offline page is on its way to the host.
    let arrive = () => {};
    const sent = new Promise<void>((resolve) => (arrive = resolve));
    const { takeOffline } = platform.hosting;
    const sending = vi.spyOn(platform.hosting, 'takeOffline').mockImplementation(async (projectId) => {
      await sent;
      return takeOffline(projectId);
    });
    const synced = billing.syncAfterBilling('leaving');
    await vi.waitFor(() => expect(sending).toHaveBeenCalled());
    const deleted = deletion.deleteForOwner(show);
    await vi.waitFor(async () => expect(await store.getShow('leaving')).toBeUndefined());
    expect(buildsOf(show.projectId!)).not.toEqual([]);
    arrive();
    await synced;
    expect(await deleted).toBe(true);
    expect(await leftOf(show)).toEqual(nothing);
    expect(logged).not.toHaveBeenCalled();
  });

  test('a rebuild for a resumed plan is not sent to a show deleted meanwhile', async () => {
    await makeShow('resumed', { plan: active });
    await publishes('resumed', settings());
    await store.updateShow('resumed', { plan: canceled });
    await publish.syncWithPlan('resumed');
    pass(60 * MINUTE);
    await publish.refreshBuildingDeployments();
    // Bought again and deleted before the site followed: only one of the two lands.
    const show = await now('resumed');
    expect(await deletion.deleteForOwner(show)).toBe(true);
    const sent = vi.spyOn(platform.hosting, 'deploy');
    await billing.handleBillingEvent({
      showId: 'resumed',
      ownerId: 'u1',
      subscriptionId: 'sub_2',
      changes: [{ type: 'subscribed', subscriptionId: 'sub_2', at: 1 }]
    });
    await billing.syncAfterBilling('resumed');
    expect(sent).not.toHaveBeenCalled();
    expect(fakeControls.revokedSubscriptions!()).toContain('sub_2');
    expect(await leftOf(show)).toEqual(nothing);
  });

  test('is only for its owner, as of the moment it is deleted', async () => {
    const show = await makeShow('claimed', { claimToken: 'tok' });
    expect(await domains.handOver('claimed', 'tok', 'u2')).toBeDefined();
    expect(await deletion.deleteForOwner(show)).toBe(false);
    expect((await now('claimed')).ownerId).toBe('u2');
  });

  test('a deleted show can’t be claimed, changed, built or published', async () => {
    const show = await makeShow('gone', { claimToken: 'tok-gone' });
    await previews('gone');
    vi.spyOn(platform.hosting, 'deleteProject').mockRejectedValueOnce(new Error('down'));
    await deletion.deleteForOwner(show);
    expect(await store.getShowByClaimToken('tok-gone')).toBeUndefined();
    expect(await domains.handOver('gone', 'tok-gone', 'u2')).toBeUndefined();
    expect(await store.changePlan('gone', () => active)).toBe(false);
    expect(await store.takeLock('submit', 'gone', 'late')).toBe(false);
    expect(await store.showsToReconcile()).toEqual([]);
    const at = new Date();
    expect(await store.reservePreview({ id: 'late', showId: 'gone', ownerId: 'u1', countedFor: 'u1', at }, { caps: [] })).toBe(false);
  });

  test('a project made but never recorded is deleted by its name', async () => {
    const show = await makeShow('unrecorded');
    const projectId = await platform.hosting.ensureProject({ slug: 'unrecorded', createdAt: new Date() }, async () => true);
    await platform.hosting.addDomain(projectId, 'unrecorded.starpod.dev');
    await deletion.deleteForOwner(show);
    expect(await leftOf({ ...show, projectId })).toEqual(nothing);
  });

  test('waits for a project being set up, then deletes it', async () => {
    const show = await makeShow('settingup');
    expect(await store.takeLock('submit', 'settingup', 'setup')).toBe(true);
    setTimeout(async () => {
      const projectId = await platform.hosting.ensureProject({ slug: 'settingup', createdAt: new Date() }, async () => true);
      await store.updateShow('settingup', { projectId });
      await store.releaseLock('submit', 'settingup', 'setup');
    }, 600);
    await store.markDeleted('settingup', 'u1');
    vi.useRealTimers();
    await deletion.deleteShow('settingup', 5000);
    expect(await store.deletedShows('settingup')).toEqual([]);
    expect(await leftOf({ ...show, projectId: await platform.hosting.ensureProject({ slug: 'settingup', createdAt: new Date() }, async () => true) })).toEqual(nothing);
  });

  test('one that stalled holding a lock is overtaken, and can’t go on', async () => {
    const show = await fullShow('stalled');
    expect(await store.takeLock('submit', 'stalled', 'stalled-holder')).toBe(true);
    await store.markDeleted('stalled', 'u1');
    await deletion.finishDeletions();
    expect(await leftOf(show)).toMatchObject({ builds: 1, seen: false });
    pass(3 * MINUTE);
    await deletion.finishDeletions();
    expect(await leftOf(show)).toEqual(nothing);
    expect(await store.renewLock('submit', 'stalled', 'stalled-holder')).toBe(false);
  });

  test('a preview whose show is deleted while its feed is read is never sent', async () => {
    await makeShow('reading');
    await publish.projectOf(await now('reading'));
    const show = await now('reading');
    const started = await limits.startPreview(ada, show, Date.now());
    if (!started.ok) throw new Error(started.message);
    const send = vi.spyOn(platform.hosting, 'deploy');
    // The feed is cached by address, so this one is its own.
    whileReading = () => deletion.deleteForOwner(show);
    const what = { ...settings(), rssFeed: 'https://example.com/deleted-meanwhile.xml' };
    await expect(publish.deployPreview(show, what, started.reserved)).rejects.toBeInstanceOf(publish.NotOwned);
    expect(send).not.toHaveBeenCalled();
  });

  test('gives the account no fresh start on previews for a day, but frees its place at once', async () => {
    await makeShow('spent');
    await makeShow('second');
    expect(await limits.canCreateShow(ada)).toMatchObject({ ok: false });
    for (let i = 0; i < limits.TRIAL_PREVIEWS_PER_ACCOUNT_PER_HOUR; i++) await previews('spent');
    await deletion.deleteForOwner(await now('spent'));
    expect(await limits.canCreateShow(ada)).toEqual({ ok: true });
    expect(await limits.canPreview(ada, await now('second'), Date.now())).toMatchObject({
      ok: false,
      message: expect.stringContaining('in the last hour')
    });
    const rows = () => db.select({ id: t.show.id }).from(t.show).where(eq(t.show.id, 'spent'));
    expect(await rows()).toHaveLength(1);
    await dayLater();
    expect(await rows()).toEqual([]);
    expect(await store.deploymentsOf('spent')).toEqual([]);
  });

  test('a checkout finished after its show was deleted is revoked, whether or not the row is still there', async () => {
    const urls = { email: ada.email, successUrl: '/app', cancelUrl: '/app' };
    const pay = async (checkout: { url: string }) => {
      const { event } = fakeControls.checkoutSession!(checkout.url.split('/').pop()!)!;
      await billing.handleBillingEvent(event);
      return event.subscriptionId;
    };
    const show = await makeShow('paying');
    const first = await platform.billing.checkoutSubscription({ showId: 'paying', ownerId: 'u1', ...urls });
    const second = await platform.billing.checkoutSubscription({ showId: 'paying', ownerId: 'u1', ...urls });
    vi.spyOn(platform.hosting, 'deleteProject').mockRejectedValueOnce(new Error('down'));
    await deletion.deleteForOwner(show);
    expect(await store.deletedShows('paying')).toHaveLength(1);
    const early = await pay(first);
    await deletion.finishDeletions();
    expect(await db.select().from(t.show).where(eq(t.show.id, 'paying'))).toEqual([]);
    const late = await pay(second);
    expect(fakeControls.revokedSubscriptions!()).toEqual(expect.arrayContaining([early, late]));
  });

  test('of a deletion and a subscription at once, one wins', async () => {
    for (let i = 0; i < 5; i++) {
      const id = `race${i}`;
      const show = await makeShow(id);
      const [deleted, subscribed] = await Promise.all([
        store.markDeleted(id, show.ownerId),
        store.changePlan(id, () => active, 'u1')
      ]);
      expect([deleted, subscribed].filter(Boolean)).toHaveLength(1);
    }
  });
});

describe('the request to delete a show', () => {
  const ask = async (id: string, body: unknown, userId = 'u1') => {
    const { DELETE } = await import('../src/pages/api/shows/[id]/index');
    return DELETE({
      params: { id },
      request: new Request(`http://localhost/api/shows/${id}`, { method: 'DELETE', body: JSON.stringify(body) }),
      locals: { signedIn: { user: { id: userId, email: ada.email } } }
    } as unknown as APIContext);
  };

  test('needs the show’s address typed, and its owner', async () => {
    await makeShow('typed');
    expect((await ask('typed', {})).status).toBe(400);
    expect((await ask('typed', { confirm: 'typo' })).status).toBe(400);
    expect((await ask('typed', { confirm: 'typed' }, 'u2')).status).toBe(404);
    expect(await store.getShow('typed')).toBeDefined();
    expect((await ask('typed', { confirm: 'typed' })).status).toBe(204);
    expect((await ask('typed', { confirm: 'typed' })).status).toBe(404);
  });

  test.each(['active', 'past_due', 'paused'] as const)('says how to cancel first while a subscription is %s', async (state) => {
    await makeShow('subscribed', { plan: { state, subscriptionId: 'sub_1' } });
    const response = await ask('subscribed', { confirm: 'subscribed' });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: expect.stringMatching(/Cancel Standard.*billing portal/) });
  });
});

describe('uploading a picture', () => {
  const send = async (id: string, size: number) => {
    const { POST } = await import('../src/pages/api/shows/[id]/photo');
    const form = new FormData();
    form.set('photo', new File([new Uint8Array(size).fill(serial++ % 256)], 'photo.png', { type: 'image/png' }));
    return POST({
      params: { id },
      request: new Request(`http://localhost/api/shows/${id}/photo`, { method: 'POST', body: form }),
      locals: { signedIn: { user: ada } }
    } as unknown as APIContext);
  };

  test('is refused past what a show may have, and the file is not kept', async () => {
    await makeShow('hoarder');
    expect((await send('hoarder', 10)).status).toBe(201);
    const list = platform.storage.listImages.bind(platform.storage);
    const full = Array.from({ length: limits.IMAGES_PER_SHOW - 1 }, (_, i) => `https://blob.example/${i}.png`);
    vi.spyOn(platform.storage, 'listImages').mockImplementation(async (prefix) => [...(await list(prefix)), ...(prefix.startsWith('people') ? full : [])]);
    const refused = await send('hoarder', 10);
    expect(refused.status).toBe(429);
    expect(await refused.json()).toEqual({ error: expect.stringContaining(`${limits.IMAGES_PER_SHOW} photos`) });
    vi.restoreAllMocks();
    expect(await photos.imagesOf('hoarder')).toHaveLength(1);
  });

  test('one that lands after its show was deleted is not kept', async () => {
    const show = await makeShow('uploading');
    const put = platform.storage.putImage.bind(platform.storage);
    vi.spyOn(platform.storage, 'putImage').mockImplementation(async (...args) => {
      await deletion.deleteForOwner(show);
      return put(...args);
    });
    expect((await send('uploading', 10)).status).toBe(404);
    expect(await photos.imagesOf('uploading')).toEqual([]);
  });

  test.each([
    ['its show’s pictures can’t be counted', () => vi.spyOn(platform.storage, 'listImages')],
    ['its show can’t be read', () => vi.spyOn(store, 'getShow')]
  ])('one is not kept when, once it is stored, %s', async (_what, spy) => {
    await makeShow('unsure');
    const put = platform.storage.putImage.bind(platform.storage);
    let failing: { mockRestore(): void } | undefined;
    vi.spyOn(platform.storage, 'putImage').mockImplementation(async (...args) => {
      const url = await put(...args);
      failing = spy().mockRejectedValue(new Error('down'));
      return url;
    });
    await expect(send('unsure', 10)).rejects.toThrow('down');
    failing!.mockRestore();
    expect(await photos.imagesOf('unsure')).toEqual([]);
  });

  test('the same file again, or for another show, is a picture of its own', async () => {
    const same = () => new TextEncoder().encode('one logo');
    const png = { extension: 'png', contentType: 'image/png' };
    await makeShow('twice');
    await makeShow('sharer');
    const url = await photos.storeImage('twice', 'photo', png, same());
    await photos.storeImage('twice', 'photo', png, same());
    await photos.storeImage('sharer', 'photo', png, same());
    expect(await (await fetch(url)).text()).toBe('one logo');
    await platform.storage.deleteImages([url]);
    expect(await photos.imagesOf('twice')).toHaveLength(1);
    expect(await photos.imagesOf('sharer')).toHaveLength(1);
  });
});

test('the hourly pass finishes a deletion', async () => {
  const show = await fullShow('hourly');
  vi.spyOn(platform.hosting, 'deleteProject').mockRejectedValueOnce(new Error('down'));
  await deletion.deleteForOwner(show);
  const { GET } = await import('../src/pages/api/cron/feeds');
  const request = new Request('http://localhost/api/cron/feeds', { headers: { authorization: 'Bearer cron-secret' } });
  expect((await GET({ request } as unknown as APIContext)).status).toBe(200);
  expect(await leftOf(show)).toEqual(nothing);
});

test('the hourly pass finishes a deletion before it waits for any feed', async () => {
  const show = await fullShow('starved');
  vi.spyOn(platform.hosting, 'deleteProject').mockRejectedValueOnce(new Error('down'));
  await deletion.deleteForOwner(show);
  const slow = { ...settings(), rssFeed: 'https://example.com/slow.xml' };
  await makeShow('listening', { plan: active, published: slow });
  let answer = () => {};
  const answered = new Promise<void>((resolve) => (answer = resolve));
  const reading = new Promise<void>((resolve) => {
    whileReading = async () => {
      resolve();
      await answered;
    };
  });
  const { GET } = await import('../src/pages/api/cron/feeds');
  const request = new Request('http://localhost/api/cron/feeds', { headers: { authorization: 'Bearer cron-secret' } });
  const pass = GET({ request } as unknown as APIContext) as Promise<Response>;
  await reading;
  expect(await leftOf(show)).toEqual(nothing);
  answer();
  expect((await pass).status).toBe(200);
});
