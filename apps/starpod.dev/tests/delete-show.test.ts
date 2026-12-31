import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import type { Vercel } from '@vercel/sdk';
import type { APIContext } from 'astro';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

import { hue, type Show } from '../src/server/model';
import { vercelHosting } from '../src/server/platform/vercel-hosting';

// Deleting a show, on the fake platform and a scratch database.
const migrations = resolve('drizzle');
/** The SQL that "Rolling the app back" in PLATFORM.md has staff run before a rollback, and after going forward again. */
const [beforeRollback, afterRollback] = readFileSync('PLATFORM.md', 'utf8')
  .split('```sql\n')
  .slice(1)
  .map((block) => block.split('```')[0].split(';').filter((statement) => statement.trim()))
  .filter((statements) => statements.join().includes('deleting_at'));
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
  process.env.TURSO_DATABASE_URL = ':memory:';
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
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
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
/** A day on, nothing of the deleted show's can arrive any more, and the hourly pass lets go of its address. */
const dayLater = async () => {
  pass(DAY + 2 * HOUR);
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

/** Connects a domain whose TXT record is there already. */
async function connect(show: Show, name: string) {
  const { proofRecord } = await import('../src/server/domain-proof');
  const { hostOf } = await import('../src/lib/dns-check');
  const record = proofRecord(show, name);
  fakeControls.addTxtRecord!(hostOf(record, name), record.value);
  return domains.connectDomain(show, name);
}

/** A show with one of everything: a project with builds, a domain and its twin, a photo and a logo. */
async function fullShow(id: string) {
  await makeShow(id);
  await previews(id);
  await upload(id);
  await upload(id, 'logo');
  const connected = await connect(await now(id), `${id}.com`);
  if (!connected.ok) throw new Error(connected.message);
  return now(id);
}
/** What the fake host has now. */
const host = () =>
  JSON.parse(readFileSync('.data/fake-hosting.json', 'utf8')) as {
    projects: Record<string, string>;
    deployments: Record<string, { projectId: string }>;
  };
/** The IDs of the builds the fake host has for a project. */
const buildsOf = (projectId: string) => {
  const { deployments } = host();
  return Object.keys(deployments).filter((id) => deployments[id].projectId === projectId);
};
/** Everything the database says of a show: its row and its builds'. */
const held = async (id: string) =>
  JSON.stringify([
    await db.select().from(t.show).where(eq(t.show.id, id)),
    await db.select().from(t.deployment).where(eq(t.deployment.showId, id))
  ]);
/** What is left of a show anywhere, under the project it had. */
async function leftOf(show: Show) {
  const { projectId } = show;
  return {
    project: Object.values(host().projects).includes(projectId!),
    builds: buildsOf(projectId!).length,
    bindings: (await platform.hosting.listDomains(projectId!)).length,
    images: (await photos.imagesOf(show.id)).length,
    domains: (await store.domainsOf(show.id)).length,
    seen: Boolean(await store.getShow(show.id))
  };
}
const nothing = { project: false, builds: 0, bindings: 0, images: 0, domains: 0, seen: false };

describe('deleting a show', () => {
  test('removes its domains, project, pictures and records, and nobody else’s', async () => {
    const [mine, other] = [await fullShow('mine'), await fullShow('other')];
    const before = await leftOf(other);
    expect(before).toEqual({ project: true, builds: 1, bindings: 2, images: 2, domains: 1, seen: true });
    expect(await deletion.deleteForOwner(mine)).toBe(true);
    expect(await leftOf(mine)).toEqual(nothing);
    expect(await leftOf(other)).toEqual(before);
    expect((await store.showsOf('u1')).map((s) => s.id)).toEqual(['other']);
    // Its domain is free again at once, and its address a day later. The new project is not the old one.
    await makeShow('second');
    expect(await connect(await now('second'), 'mine.com')).toMatchObject({ ok: true });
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

  const NOT_THEIRS = new Error('linked to a repository');

  test('a project that can’t be deleted is left as it is, and its address and domain stay taken until it goes', async () => {
    const show = await fullShow('refused');
    await store.saveDraft('refused', 'u1', { ...settings(), blurb: 'a private matter' });
    const refused = vi.spyOn(platform.hosting, 'deleteProject').mockRejectedValue(NOT_THEIRS);
    await deletion.deleteForOwner(show);
    // It may be something else's, and so may the domain on it.
    expect(await leftOf(show)).toEqual({ project: true, builds: 1, bindings: 2, images: 0, domains: 1, seen: false });
    for (const theirs of ['a private matter', 'example.com', 'Fixture']) expect(await held('refused')).not.toContain(theirs);
    await dayLater();
    expect(await onboarding.slugAvailable('refused')).toBe(false);
    await makeShow('fresh');
    const again = async () => connect(await now('fresh'), 'refused.com');
    expect(await again()).toMatchObject({ ok: false, status: 409 });

    // Staff made sure that only the show used it, and deleted it by hand.
    refused.mockRestore();
    await platform.hosting.deleteProject({ ...show, createdAt: new Date() }, async () => {});
    await deletion.finishDeletions();
    expect(await onboarding.slugAvailable('refused')).toBe(true);
    expect(await again()).toMatchObject({ ok: true });
  });

  test('a domain that a stalled request puts on such a project after a pass is still known, and goes with the project', async () => {
    await makeShow('lagging');
    await publish.projectOf(await now('lagging'));
    const show = await now('lagging');
    const { addDomain } = platform.hosting;
    let land = () => {};
    const landing = new Promise<void>((resolve) => (land = resolve));
    const adding = vi.spyOn(platform.hosting, 'addDomain').mockImplementationOnce(async (...args) => {
      await landing;
      return addDomain(...args);
    });
    const connecting = connect(show, 'lagging.com');
    await vi.waitFor(() => expect(adding).toHaveBeenCalled());
    const refused = vi.spyOn(platform.hosting, 'deleteProject').mockRejectedValue(NOT_THEIRS);
    await store.markDeleted('lagging', 'u1');
    // Past the lease of the request that stalled.
    pass(3 * MINUTE);
    await deletion.finishDeletions();
    land();
    await expect(connecting).rejects.toBeInstanceOf(publish.Busy);
    expect(await leftOf(show)).toMatchObject({ bindings: 1, domains: 1 });
    refused.mockRestore();
    await deletion.finishDeletions();
    expect(await leftOf(show)).toEqual(nothing);
  });

  test('a show that never got a project frees its domain, though the project by its name is something else’s', async () => {
    const show = await makeShow('namesake');
    vi.spyOn(platform.hosting, 'ensureProject').mockRejectedValue(NOT_THEIRS);
    vi.spyOn(platform.hosting, 'deleteProject').mockRejectedValue(NOT_THEIRS);
    expect(await connect(show, 'namesake.com')).toMatchObject({ ok: true, value: { proving: true } });
    expect(platform.hosting.ensureProject).toHaveBeenCalled();
    expect(await store.domainsOf('namesake')).toHaveLength(1);
    await deletion.deleteForOwner(show);
    expect(await store.domainsOf('namesake')).toEqual([]);
    await dayLater();
    expect(await onboarding.slugAvailable('namesake')).toBe(false);
  });

  test('a domain still waiting for its TXT record is free again at once', async () => {
    await makeShow('waiting');
    expect(await domains.connectDomain(await now('waiting'), 'waiting.com')).toMatchObject({ ok: true, value: { proving: true } });
    await deletion.deleteForOwner(await now('waiting'));
    expect(await store.getDomain('waiting.com')).toBeUndefined();
  });

  test('one that stalled looking its project up can’t delete the next show’s at the address', async () => {
    const show = await makeShow('reused');
    const deleteProject = vi.fn();
    const getProject = vi
      .fn()
      .mockRejectedValue(Object.assign(new Error('Not found'), { statusCode: 404 }))
      .mockImplementationOnce(async () => {
        await dayLater();
        expect(await onboarding.slugAvailable('reused')).toBe(true);
        await makeShow('next', { slug: 'reused', ownerId: 'u2' });
        return { id: 'prj_next', name: 'starpod-reused', createdAt: Date.now() };
      });
    const deployments = { getDeployments: async () => ({ deployments: [{ meta: { studioRef: 'pending:1' } }] }) };
    const real = vercelHosting({ projects: { getProject, deleteProject }, deployments } as unknown as Vercel, 'team_1', 'sites.example', 'token');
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
    await store.changePlan('ended', () => canceled);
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
    await store.changePlan('leaving', () => canceled);
    const show = await now('leaving');
    // Polar was answered already; the offline page is on its way to the host.
    let arrive = () => {};
    const sent = new Promise<void>((resolve) => (arrive = resolve));
    const { takeOffline } = platform.hosting;
    const sending = vi.spyOn(platform.hosting, 'takeOffline').mockImplementation(async (...args) => {
      await sent;
      return takeOffline(...args);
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

  test('an offline page whose answer was lost goes with the show, and nothing looks for it again', async () => {
    await makeShow('lostpage', { plan: active });
    await publishes('lostpage', settings());
    await store.changePlan('lostpage', () => canceled);
    const show = await now('lostpage');
    const { takeOffline } = platform.hosting;
    vi.spyOn(platform.hosting, 'takeOffline').mockImplementationOnce(async (...args) => {
      await takeOffline(...args);
      throw new Error('socket hang up');
    });
    await billing.syncAfterBilling('lostpage');
    expect((await store.deploymentsOf('lostpage'))[0]).toMatchObject({ state: 'building', offline: true });
    expect(await deletion.deleteForOwner(show)).toBe(true);
    expect(await leftOf(show)).toEqual(nothing);
    expect(await store.deploymentsOf('lostpage')).toEqual([]);
    pass(HOUR);
    const looked = vi.spyOn(platform.hosting, 'findDeployment');
    await publish.refreshBuildingDeployments();
    expect(looked).not.toHaveBeenCalled();
  });

  test('an email about failing builds that Resend answers after the show was deleted leaves nothing behind', async () => {
    const { tellOwner } = await import('../src/server/rebuilds');
    await makeShow('told', { plan: active });
    await publishes('told', settings());
    const show = await now('told');
    let answer = () => {};
    const mail = vi.spyOn(platform.mailer, 'sendRebuildFailing').mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const failed = { seq: show.publication!.seq, siteUrl: '', fingerprint: '', startedAt: '', count: 2 };
    const telling = tellOwner(show, { state: 'error', id: 'dpl_failed', target: 'production', message: 'exit code 1', failed }, false);
    await vi.waitFor(() => expect(mail).toHaveBeenCalled());
    await store.changePlan('told', () => canceled);
    expect(await deletion.deleteForOwner(await now('told'))).toBe(true);
    answer();
    await telling;
    expect(await leftOf(show)).toEqual(nothing);
    expect(await store.deploymentsOf('told')).toEqual([]);
    const [row] = await db.select({ publication: t.show.publication }).from(t.show).where(eq(t.show.id, 'told'));
    expect(row).toEqual({ publication: null });
  });

  test('a rebuild for a resumed plan is not sent to a show deleted meanwhile', async () => {
    await makeShow('resumed', { plan: active });
    await publishes('resumed', settings());
    await store.changePlan('resumed', () => canceled);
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
    // Real from the start: a lock taken on the fake clock has lapsed on the real one.
    vi.useRealTimers();
    const show = await makeShow('settingup');
    expect(await store.takeLock('submit', 'settingup', 'setup')).toBe(true);
    let projectId: string | null = null;
    setTimeout(async () => {
      projectId = await platform.hosting.ensureProject({ slug: 'settingup', createdAt: new Date() }, async () => true);
      await store.updateShow('settingup', { projectId });
      await store.releaseLock('submit', 'settingup', 'setup');
    }, 600);
    await store.markDeleted('settingup', 'u1');
    await deletion.deleteShow('settingup', 5000);
    expect(projectId).toMatch(/^prj_/);
    expect(await leftOf({ ...show, projectId })).toEqual(nothing);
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

  test('an account that deleted ten is refused another for just as long as it is told', async () => {
    for (let i = 0; i < limits.DELETED_SHOWS_PER_ACCOUNT; i++) {
      expect(await limits.canCreateShow(ada)).toEqual({ ok: true });
      await deletion.deleteForOwner(await makeShow(`one-of-ten-${i}`));
      pass(10 * MINUTE);
    }
    const refused = await limits.canCreateShow(ada);
    if (refused.ok) throw new Error('Not refused');
    const room = Date.now() + refused.retryAfterSeconds * 1000;
    let passes = 0;
    while (!(await limits.canCreateShow(ada)).ok) {
      pass(HOUR);
      passes++;
      await deletion.finishDeletions();
    }
    expect(passes).toBeGreaterThan(20);
    expect(Math.abs(Date.now() - room)).toBeLessThanOrEqual(HOUR);
  });

  describe('a checkout open when its show is deleted', () => {
    const open = (showId: string) =>
      platform.billing.checkoutSubscription({ showId, ownerId: 'u1', email: ada.email, successUrl: '/app', cancelUrl: '/app' });
    /** The buyer pays, and Polar's webhook brings the event. */
    const pay = async (checkout: { url: string }) => {
      const { event } = fakeControls.payCheckout!(checkout.url.split('/').pop()!)!;
      return { id: event.subscriptionId, delivered: billing.handleBillingEvent(event) };
    };
    const revoked = () => fakeControls.revokedSubscriptions!();

    test('is revoked when it is paid, whether or not the row is still there', async () => {
      const show = await makeShow('paying');
      const [first, second] = [await open('paying'), await open('paying')];
      await deletion.deleteForOwner(show);
      expect(await store.deletedShows('paying')).toHaveLength(1);
      const early = await pay(first);
      await early.delivered;
      await dayLater();
      expect(await store.deletedShows('paying')).toEqual([]);
      const late = await pay(second);
      await late.delivered;
      expect(revoked()).toEqual(expect.arrayContaining([early.id, late.id]));
    });

    test('is revoked by the hourly pass if the webhook never could, and the row stays until it is', async () => {
      const show = await makeShow('charged');
      const checkout = await open('charged');
      await deletion.deleteForOwner(show);
      const down = vi.spyOn(platform.billing, 'revokeSubscription').mockRejectedValue(new Error('Polar is down'));
      pass(23 * HOUR);
      // Answered: enough failures in a row would have Polar turn the webhook off for every show.
      const { id, delivered } = await pay(checkout);
      await delivered;
      await dayLater();
      expect(revoked()).not.toContain(id);
      down.mockRestore();
      pass(HOUR);
      await deletion.finishDeletions();
      expect(revoked()).toContain(id);
      expect(await store.deletedShows('charged')).toEqual([]);
    });

    test('is not forgotten if it is paid after the last pass asked Polar, and can’t be revoked then', async () => {
      const show = await makeShow('lastpass');
      const checkout = await open('lastpass');
      await deletion.deleteForOwner(show);
      const { openSubscriptions } = platform.billing;
      let paid = '';
      vi.spyOn(platform.billing, 'revokeSubscription').mockRejectedValueOnce(new Error('Polar is down'));
      vi.spyOn(platform.billing, 'openSubscriptions').mockImplementationOnce(async (id) => {
        const before = await openSubscriptions(id);
        const payment = await pay(checkout);
        await payment.delivered;
        paid = payment.id;
        return before;
      });
      await dayLater();
      expect(revoked()).not.toContain(paid);
      pass(HOUR);
      await deletion.finishDeletions();
      expect(revoked()).toContain(paid);
      await dayLater();
      expect(await store.deletedShows('lastpass')).toEqual([]);
    });

    test('is Polar’s to send again if it can’t be revoked and the row is gone', async () => {
      const show = await makeShow('forgotten');
      const checkout = await open('forgotten');
      await deletion.deleteForOwner(show);
      await dayLater();
      vi.spyOn(platform.billing, 'revokeSubscription').mockRejectedValue(new Error('Polar is down'));
      await expect((await pay(checkout)).delivered).rejects.toThrow('Polar is down');
    });

    test('is not taken for one that was paid', async () => {
      const show = await makeShow('unpaid');
      await open('unpaid');
      const revoke = vi.spyOn(platform.billing, 'revokeSubscription');
      await deletion.deleteForOwner(show);
      await dayLater();
      expect(revoke).not.toHaveBeenCalled();
      expect(logged).not.toHaveBeenCalled();
    });

    test('is asked after though the project can’t be deleted, and what can be deleted goes though Polar is down', async () => {
      const show = await fullShow('apart');
      vi.spyOn(platform.billing, 'openSubscriptions').mockRejectedValueOnce(new Error('Polar is down'));
      await deletion.deleteForOwner(show);
      expect(await leftOf(show)).toEqual(nothing);

      const stuck = await fullShow('stuck');
      const { id, delivered } = await pay(await open('stuck'));
      await store.markDeleted('stuck', 'u1');
      await delivered;
      expect(revoked()).toContain(id);
      const again = await open('stuck');
      vi.spyOn(platform.hosting, 'deleteProject').mockRejectedValue(new Error('linked to a repository'));
      fakeControls.payCheckout!(again.url.split('/').pop()!);
      await deletion.finishDeletions();
      expect(await platform.billing.openSubscriptions(stuck.id)).toEqual([]);
    });
  });

  test('its settings go at once, though its row stays for a day', async () => {
    await makeShow('private', { plan: active });
    await publishes('private', { ...settings(), blurb: 'a private matter' });
    await store.changePlan('private', () => canceled);
    expect(await held('private')).toContain('a private matter');
    await deletion.deleteForOwner(await now('private'));
    expect(await store.deletedShows('private')).toHaveLength(1);
    for (const theirs of ['a private matter', 'example.com', 'Fixture', 'prj_']) expect(await held('private')).not.toContain(theirs);
  });

  describe('a request under way when its show is deleted puts nothing back', () => {
    const secret = { ...settings(), blurb: 'a private matter' };
    /** Holds the host's next answer to `method` until the show has been deleted. */
    const answersLate = (method: 'deploy' | 'deploymentStatus') => {
      const answer = platform.hosting[method] as (...args: unknown[]) => Promise<unknown>;
      let release = () => {};
      const deleted = new Promise<void>((resolve) => (release = resolve));
      const asked = vi.spyOn(platform.hosting, method).mockImplementationOnce((async (...args: unknown[]) => {
        const answered = await answer(...args);
        await deleted;
        return answered;
      }) as never);
      return { asked: () => vi.waitFor(() => expect(asked).toHaveBeenCalled()), release };
    };
    const marked = async (id: string) => {
      expect(await store.markDeleted(id, 'u1')).toBe(true);
      await store.emptyDeletedShow(id);
      expect(await held(id)).not.toContain('a private matter');
    };

    test('a build that turned ready', async () => {
      await makeShow('ready', { plan: active });
      const { id } = await publish.deploy(await now('ready'), secret);
      pass(5000);
      const late = answersLate('deploymentStatus');
      const refreshed = publish.refreshDeployment(id);
      await late.asked();
      await store.changePlan('ready', () => canceled);
      await marked('ready');
      late.release();
      await refreshed;
      expect(await held('ready')).not.toContain('a private matter');
    });

    test('a Publish that was being sent, whose build then goes with the project', async () => {
      await makeShow('sending', { plan: active });
      const projectId = await publish.projectOf(await now('sending'));
      const show = await now('sending');
      const late = answersLate('deploy');
      const sent = publish.deploy(show, secret);
      await late.asked();
      await store.changePlan('sending', () => canceled);
      await marked('sending');
      late.release();
      await sent;
      expect(buildsOf(projectId)).toHaveLength(1);
      expect(await held('sending')).not.toContain('a private matter');
      await deletion.finishDeletions();
      expect(await leftOf(show)).toEqual(nothing);
    });

    test('a preview that no limit counts, whose record went with the show', async () => {
      await makeShow('uncounted');
      await publish.projectOf(await now('uncounted'));
      const reserved = { id: 'pending:uncounted', showId: 'uncounted', ownerId: 'u1', countedFor: null, at: new Date() };
      expect(await store.reservePreview(reserved, { caps: [] })).toBe(true);
      const late = answersLate('deploy');
      const sent = publish.deployPreview(await now('uncounted'), secret, reserved.id);
      await late.asked();
      await marked('uncounted');
      late.release();
      await expect(sent).rejects.toBeInstanceOf(publish.NotOwned);
      expect(await store.deploymentsOf('uncounted')).toEqual([]);
    });

    test('an autosave, a claim link and a Publish not sent yet', async () => {
      const show = await makeShow('typing');
      await marked('typing');
      expect(await store.saveDraft('typing', 'u1', secret)).toBe(false);
      expect(await store.setClaimToken('typing', 'u1', 'tok-late')).toBe(false);
      await store.saveDeployment('typing', {
        state: 'building',
        id: 'pending:late',
        target: 'production',
        startedAt: new Date().toISOString(),
        publishes: { seq: 1, build: 1, settings: secret, siteUrl: '', fingerprint: '' }
      });
      expect(await store.changeDraft('typing', 'u1', () => secret)).toBeUndefined();
      await store.updateShow('typing', { feed: show.feed });
      for (const late of ['a private matter', 'tok-late', 'Fixture']) expect(await held('typing')).not.toContain(late);
    });
  });

  test('one put away for a rollback is finished all the same, late payments included', async () => {
    const show = await fullShow('rolledback');
    vi.spyOn(platform.hosting, 'deleteProject').mockRejectedValueOnce(new Error('down'));
    const checkout = await platform.billing.checkoutSubscription({ showId: show.id, ownerId: 'u1', email: ada.email, successUrl: '/app', cancelUrl: '/app' });
    await deletion.deleteForOwner(show);
    const live = await makeShow('unaffected');
    // Once before the rollback and twice after it.
    for (let run = 0; run < 3; run++) for (const statement of beforeRollback) await db.run(sql.raw(statement));
    expect(await now('unaffected')).toEqual(live);
    const [{ ownerId }] = await db.select({ ownerId: t.show.ownerId }).from(t.show).where(eq(t.show.id, show.id));
    expect(ownerId).toBe('deleted-shows');
    // The older version changes only projects it finds, so it must not find this one. Marked once, however often it ran.
    expect((await store.deletedShows(show.id))[0].projectId).toBe(`put-away:${show.projectId}`);
    // Paid while the older version ran, which kept no note of it.
    const { event } = fakeControls.payCheckout!(checkout.url.split('/').pop()!)!;
    // An hourly pass before staff take the mark off must not count the project as gone.
    await dayLater();
    expect(fakeControls.revokedSubscriptions!()).toContain(event.subscriptionId);
    expect(await leftOf(show)).toMatchObject({ project: true, domains: 1 });
    for (let run = 0; run < 2; run++) for (const statement of afterRollback) await db.run(sql.raw(statement));
    await dayLater();
    expect(await leftOf(show)).toEqual(nothing);
    expect(await store.deletedShows(show.id)).toEqual([]);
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

  test('one whose show is deleted while its pictures are counted is not kept', async () => {
    const show = await makeShow('counting');
    const { listImages } = platform.storage;
    vi.spyOn(platform.storage, 'listImages').mockImplementationOnce(async (prefix) => {
      const images = await listImages(prefix);
      await deletion.deleteForOwner(show);
      return images;
    });
    expect((await send('counting', 10)).status).toBe(404);
    expect(await photos.imagesOf('counting')).toEqual([]);
  });

  test('one that lands after its show was deleted, and whose request then stops, goes with the next hourly pass', async () => {
    await deletion.deleteForOwner(await fullShow('interrupted'));
    // Stored, and nothing after it ran.
    await upload('interrupted');
    expect(await photos.imagesOf('interrupted')).toHaveLength(1);
    pass(HOUR);
    await deletion.finishDeletions();
    expect(await photos.imagesOf('interrupted')).toEqual([]);
  });

  test('is kept when storage or the database stops answering once it is stored, so its place is not lost', async () => {
    await makeShow('unsure');
    const put = platform.storage.putImage.bind(platform.storage);
    vi.spyOn(platform.storage, 'putImage').mockImplementation(async (...args) => {
      const url = await put(...args);
      for (const method of ['listImages', 'deleteImages'] as const) vi.spyOn(platform.storage, method).mockRejectedValue(new Error('down'));
      vi.spyOn(store, 'getShow').mockRejectedValue(new Error('down'));
      return url;
    });
    const answered = await send('unsure', 10);
    expect(answered.status).toBe(201);
    const { url } = (await answered.json()) as { url: string };
    vi.restoreAllMocks();
    expect(await photos.imagesOf('unsure')).toEqual([url]);
  });

  test('says why it was refused though the file can’t be deleted yet', async () => {
    const show = await makeShow('late');
    const put = platform.storage.putImage.bind(platform.storage);
    vi.spyOn(platform.storage, 'putImage').mockImplementation(async (...args) => {
      await deletion.deleteForOwner(show);
      vi.spyOn(platform.storage, 'deleteImages').mockRejectedValueOnce(new Error('down'));
      return put(...args);
    });
    expect((await send('late', 10)).status).toBe(404);
    await deletion.finishDeletions();
    expect(await photos.imagesOf('late')).toEqual([]);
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

/** The hourly pass, as Vercel asks for it. */
async function hourly() {
  const { GET } = await import('../src/pages/api/cron/feeds');
  const request = new Request('http://localhost/api/cron/feeds', { headers: { authorization: 'Bearer cron-secret' } });
  return (await GET({ request } as unknown as APIContext)) as Response;
}

test('a subscription that can’t be revoked doesn’t leave the show’s others charging', async () => {
  const show = await makeShow('twopaid');
  await store.markDeleted(show.id, show.ownerId);
  const open = vi.spyOn(platform.billing, 'openSubscriptions').mockResolvedValue(['sub_stuck', 'sub_other']);
  const revoke = vi.spyOn(platform.billing, 'revokeSubscription').mockImplementation(async (id) => {
    if (id === 'sub_stuck') throw new Error('Polar is down');
  });
  await expect(deletion.deleteShow(show.id)).rejects.toThrow('not all gone');
  expect(revoke).toHaveBeenCalledWith('sub_other');
  // Kept, so that the next pass tries the stuck one again.
  expect(await store.deletedShows(show.id)).toHaveLength(1);
  open.mockRestore();
  revoke.mockRestore();
});

test('the hourly pass finishes a deletion', async () => {
  const show = await fullShow('hourly');
  vi.spyOn(platform.hosting, 'deleteProject').mockRejectedValueOnce(new Error('down'));
  await deletion.deleteForOwner(show);
  expect((await hourly()).status).toBe(200);
  expect(await leftOf(show)).toEqual(nothing);
});

test('the hourly pass goes on when it can’t list the deleted shows, or the sites nobody claimed', async () => {
  const show = await fullShow('goeson');
  vi.spyOn(platform.hosting, 'deleteProject').mockRejectedValueOnce(new Error('down'));
  await deletion.deleteForOwner(show);
  const unlisted = vi.spyOn(store, 'expiredUnclaimedSites').mockRejectedValueOnce(new Error('down'));
  expect((await hourly()).status).toBe(200);
  expect(await leftOf(show)).toEqual(nothing);
  expect(unlisted).toHaveBeenCalled();
  const deletions = vi.spyOn(store, 'deletedShows').mockRejectedValueOnce(new Error('down'));
  expect((await hourly()).status).toBe(200);
  expect(deletions).toHaveBeenCalled();
});

test('the hourly pass leaves time for live shows when deletions hang, and gives each deletion its turn', async () => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  const hanging = Array.from({ length: 6 }, (_, i) => `hanging${i}`);
  for (const id of hanging) {
    await makeShow(id);
    await store.markDeleted(id, 'u1');
  }
  const tried = new Set<string>();
  vi.spyOn(platform.hosting, 'deleteProject').mockImplementation(async ({ slug }) => {
    tried.add(slug);
    await vi.advanceTimersByTimeAsync(30_000);
    throw new Error('timed out');
  });
  let began = Date.now();
  let read: number | undefined;
  whileReading = async () => void (read = Date.now() - began);
  await makeShow('waiting', { plan: active, published: { ...settings(), rssFeed: 'https://example.com/waiting.xml' } });
  expect((await hourly()).status).toBe(200);
  expect(read).toBeLessThanOrEqual(60_000);
  for (let i = 0; i < 2; i++) {
    pass(HOUR);
    began = Date.now();
    await hourly();
  }
  expect([...tried].sort()).toEqual(hanging);
});

test('the hourly pass goes on to live shows after a minute though one deletion is still under way, and a later one finishes it', async () => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  const show = await fullShow('endless');
  await store.markDeleted(show.id, 'u1');
  let started = () => {};
  const underWay = new Promise<void>((resolve) => (started = resolve));
  let cutOff = (_: Error) => {};
  vi.spyOn(platform.hosting, 'deleteProject').mockImplementationOnce(() => {
    started();
    return new Promise((_, reject) => (cutOff = reject));
  });
  let read = false;
  whileReading = async () => void (read = true);
  await makeShow('patient', { plan: active, published: { ...settings(), rssFeed: 'https://example.com/patient.xml' } });
  const checked = hourly();
  await underWay;
  expect(read).toBe(false);
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect((await checked).status).toBe(200);
  expect(read).toBe(true);
  expect(await leftOf(show)).not.toEqual(nothing);

  cutOff(new Error('the function ended'));
  await vi.waitFor(() => expect(logged).toHaveBeenCalledWith(expect.stringContaining('endless'), expect.anything()));
  pass(HOUR);
  await hourly();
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
  const checked = hourly();
  await reading;
  expect(await leftOf(show)).toEqual(nothing);
  answer();
  expect((await checked).status).toBe(200);
});
