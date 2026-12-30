// Sites an agent makes with no account: what the caps allow, what a retry
// does, what the site token reaches, and what the hourly pass removes.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

import { HOUSE_ACCOUNT } from '../src/server/house-account';
import { hue, type Plan, type Show, type ShowSettings } from '../src/server/model';

// Reading the feed and building the first preview are somebody else's job;
// these tests are about everything that happens around them.
const found = vi.hoisted(() => vi.fn());
vi.mock('../src/server/find-show', async (original) => ({
  ...(await original<typeof import('../src/server/find-show')>()),
  findShow: found
}));
vi.mock('../src/server/onboarding', async (original) => ({
  ...(await original<typeof import('../src/server/onboarding')>()),
  firstPreview: vi.fn(async () => {})
}));

let agents: typeof import('../src/server/agents');
let expire: typeof import('../src/server/expire-unclaimed-sites');
let limits: typeof import('../src/server/limits');
let store: typeof import('../src/server/db/store');
let db: typeof import('../src/server/db').db;
let t: typeof import('../src/server/db/schema');
let platform: typeof import('../src/server/platform').platform;

const NOW = Date.now();
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

beforeAll(async () => {
  for (const key of ['VERCEL_TOKEN', 'POLAR_ACCESS_TOKEN', 'RESEND_API_KEY', 'BLOB_READ_WRITE_TOKEN']) delete process.env[key];
  process.env.TURSO_DATABASE_URL = `file:${join(mkdtempSync(join(tmpdir(), 'starpod-agents-')), 'test.db')}`;
  process.env.STAFF_EMAILS = 'staff@starpod.dev';
  ({ db } = await import('../src/server/db'));
  const { migrate } = await import('drizzle-orm/libsql/migrator');
  await migrate(db, { migrationsFolder: 'drizzle' });
  t = await import('../src/server/db/schema');
  store = await import('../src/server/db/store');
  limits = await import('../src/server/limits');
  agents = await import('../src/server/agents');
  expire = await import('../src/server/expire-unclaimed-sites');
  ({ platform } = await import('../src/server/platform'));
});

beforeEach(async () => {
  vi.restoreAllMocks();
  await db.delete(t.deployment);
  await db.delete(t.show);
  await db.delete(t.rateLimit);
  await db.delete(t.user);
  await db.insert(t.user).values([{ id: 'ada', name: 'Ada', email: 'ada@example.com' }]);
  await store.ensureAccount(HOUSE_ACCOUNT);
});

const settings: ShowSettings = {
  blurb: 'A show.',
  description: 'A show.',
  people: [{ id: 'ada', name: 'Ada', bio: '', photo: null, hosting: {}, exceptions: {} }],
  sponsors: [],
  platforms: {},
  rssFeed: 'https://example.com/feed.xml',
  theme: { accent: hue(292), mode: 'system' },
  analytics: true
};

const showFor = (id: string, ownerId: string, plan: Plan = { state: 'trial' }): Show => ({
  id,
  ownerId,
  slug: id,
  feed: { url: 'https://example.com/feed.xml', title: 'Fixture', description: 'A show.', people: [], fingerprint: 'f' },
  draft: settings,
  published: null,
  publication: null,
  projectId: null,
  claimToken: null,
  plan
});

/** An agent's creation, as the routes make it: a token of its own and the key the client sent. */
const stamp = (id: string, client = 'c1') => ({ key: `${client}:${id}`, client, claimToken: `tok-${id}` });

/** Creates an agent site and answers with the verdict, as addShowWithoutAccount does. */
const create = (id: string, client = 'c1', now = NOW) =>
  limits.addShowWithoutAccount(showFor(id, HOUSE_ACCOUNT.id), stamp(id, client), now);

/** Moves a site's created_at, for the windows the caps count over. */
const madeAt = (id: string, at: number) => db.update(t.show).set({ createdAt: new Date(at) }).where(eq(t.show.id, id));

/** Claims the site through its link, holding the domain lock as handOver does. */
const claim = async (id: string, ownerId: string) => {
  await store.takeLock('domain', id, 'claiming');
  const claimed = await store.claimShow(`tok-${id}`, ownerId, 'claiming');
  await store.releaseLock('domain', id, 'claiming');
  return claimed;
};

describe('what an agent may create', () => {
  test('the house account is not held to the two-trial rule', async () => {
    for (const id of ['one', 'two', 'three']) expect(await create(id)).toEqual({ ok: true });
    expect((await store.showsOf(HOUSE_ACCOUNT.id)).length).toBe(3);
    // And the house account is never staff, so the caps below do apply to it.
    expect(limits.isStaff(agents.houseAccount)).toBe(false);
  });

  test('one client gets five an hour, counted from when each was made', async () => {
    for (let n = 0; n < limits.SITES_PER_CLIENT_PER_HOUR; n++) expect(await create(`s${n}`)).toEqual({ ok: true });
    expect(await create('over')).toMatchObject({ ok: false, cap: 'client-hour' });
    // Another client has its own allowance.
    expect(await create('other', 'c2')).toEqual({ ok: true });
    // An hour on, the first ones no longer count.
    for (let n = 0; n < limits.SITES_PER_CLIENT_PER_HOUR; n++) await madeAt(`s${n}`, NOW - 2 * HOUR);
    expect(await create('later')).toEqual({ ok: true });
  });

  test('and fifty a day', async () => {
    for (let n = 0; n < limits.SITES_PER_CLIENT_PER_DAY; n++) {
      expect(await create(`s${n}`)).toEqual({ ok: true });
      // Older than an hour, so only the day's count stands in the way.
      await madeAt(`s${n}`, NOW - 23 * HOUR);
    }
    expect(await create('over')).toMatchObject({ ok: false, cap: 'client-day' });
  });

  test('every agent together gets twenty an hour', async () => {
    for (let n = 0; n < limits.SITES_WITHOUT_ACCOUNT_PER_HOUR; n++) {
      expect(await create(`s${n}`, `client-${n}`)).toEqual({ ok: true });
    }
    expect(await create('over', 'fresh')).toMatchObject({ ok: false, cap: 'all-hour' });
  });

  test('unclaimed sites are capped in all, and claiming one makes room', async () => {
    // Fill the all-time cap with sites made long ago, so only that cap bites.
    // One is really created and the rest are copies of its row, in one write.
    expect(await create('s0')).toEqual({ ok: true });
    await madeAt('s0', NOW - 2 * DAY);
    const [made] = await db.select().from(t.show);
    const copies = Array.from({ length: limits.UNCLAIMED_SITES - 1 }, (_, i) => {
      const id = `s${i + 1}`;
      return { ...made, id, slug: id, claimToken: `tok-${id}`, creationKey: `key-${id}` };
    });
    await db.insert(t.show).values(copies);
    expect(await create('over', 'fresh')).toMatchObject({ ok: false, cap: 'unclaimed' });
    await claim('s0', 'ada');
    expect(await create('after', 'fresh')).toEqual({ ok: true });
  });
});

describe('sharing what is left when many are being made', () => {
  test('past half of the hour’s sites, an address that has made two waits and a new one does not', async () => {
    for (let n = 0; n < limits.SITES_WITHOUT_ACCOUNT_PER_HOUR / 2; n++) expect(await create(`s${n}`)).toEqual({ ok: true });
    for (let n = 0; n < limits.SITES_PER_CLIENT_PER_HOUR_WHEN_BUSY; n++) expect(await create(`t${n}`, 'c2')).toEqual({ ok: true });
    expect(await create('over', 'c2')).toMatchObject({ ok: false, cap: 'client-share' });
    expect(await limits.roomForAnotherSite('c2', NOW)).toMatchObject({ ok: false, cap: 'client-share' });
    expect(await create('fresh', 'c3')).toEqual({ ok: true });
  });

  test('past half of the unclaimed sites, an address holding ten waits until one is claimed', async () => {
    expect(await create('s0')).toEqual({ ok: true });
    await madeAt('s0', NOW - 2 * DAY);
    const [made] = await db.select().from(t.show);
    const held = limits.UNCLAIMED_SITES_PER_CLIENT_WHEN_BUSY;
    await db.insert(t.show).values(
      Array.from({ length: limits.UNCLAIMED_SITES / 2 - 1 }, (_, i) => {
        const id = `s${i + 1}`;
        return { ...made, id, slug: id, claimToken: `tok-${id}`, creationKey: `key-${id}`, creationClient: i + 1 < held ? 'c1' : `other-${i}` };
      })
    );
    expect(await create('over')).toMatchObject({ ok: false, cap: 'client-share' });
    expect(await create('fresh', 'c2')).toEqual({ ok: true });
    await claim('s0', 'ada');
    expect(await create('after')).toEqual({ ok: true });
  });

  test('one IPv6 connection is one address, and an IPv4 address is itself', () => {
    const { networkOf } = agents;
    expect(networkOf('2001:db8:1:2:3:4:5:6')).toBe('2001:db8:1:2::/64');
    expect(networkOf('2001:0DB8:1:2::9')).toBe('2001:db8:1:2::/64');
    expect(networkOf('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(networkOf('2001:db8:1:3::9')).not.toBe(networkOf('2001:db8:1:2::9'));
    expect(networkOf('203.0.113.7')).toBe('203.0.113.7');
    expect(networkOf('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(networkOf('unknown')).toBe('unknown');
  });
});

describe('retrying a creation whose answer was lost', () => {
  test('the same key answers with the site it already made', async () => {
    expect(await create('first')).toEqual({ ok: true });
    const again = await store.showByCreationKey(stamp('first').key);
    expect(again?.slug).toBe('first');
    expect(again?.claimToken).toBe('tok-first');
    // Only one site, and only one of the client's allowance spent.
    expect((await store.showsOf(HOUSE_ACCOUNT.id)).length).toBe(1);
  });

  test('a second creation with a key already used is refused, not silently doubled', async () => {
    expect(await create('first')).toEqual({ ok: true });
    const clash = { ...showFor('second', HOUSE_ACCOUNT.id), slug: 'second' };
    expect(await limits.addShowWithoutAccount(clash, { ...stamp('first'), claimToken: 'tok-second' }, NOW)).toMatchObject({
      ok: false,
      cap: 'taken'
    });
    expect(await store.getShowBySlug('second')).toBeUndefined();
  });

  test('another client sending the same key gets a site of its own', async () => {
    expect(await create('mine')).toEqual({ ok: true });
    const theirs = showFor('theirs', HOUSE_ACCOUNT.id);
    expect(await limits.addShowWithoutAccount(theirs, { key: 'c2:mine', client: 'c2', claimToken: 'tok-theirs' }, NOW)).toEqual({
      ok: true
    });
    expect((await store.showsOf(HOUSE_ACCOUNT.id)).length).toBe(2);
  });
});

describe('what a site token reaches', () => {
  test('a person’s own claim link is not an agent token', async () => {
    const mine = showFor('mine', 'ada');
    await store.saveShow(mine);
    await store.setClaimToken('mine', 'ada', 'tok-mine');
    // The link works for claiming, but it is not a credential for the API.
    expect(await store.getShowByClaimToken('tok-mine')).toMatchObject({ slug: 'mine' });
    expect(await agents.agentSiteFor('tok-mine')).toMatchObject({ code: 'unauthorized', status: 401 });
  });

  test('a claim ends the token, and an edit already in flight does not land after it', async () => {
    expect(await create('handed')).toEqual({ ok: true });
    // The agent read the site, then the podcaster claimed it.
    const held = (await agents.agentSiteFor('tok-handed')) as Show;
    expect(held.slug).toBe('handed');
    expect(await claim('handed', 'ada')).toMatchObject({ ownerId: 'ada' });

    // The edit it had already prepared carries the house account, so it lands nowhere.
    const inFlight = await agents.patchAgentSettings(held, { blurb: 'Edited after the claim.' }, 'https://studio.example');
    expect(inFlight).toMatchObject({ code: 'unauthorized', status: 401 });
    expect((await store.getShow('handed'))?.draft.blurb).toBe('A show.');

    // And a fresh look with the same token finds nothing.
    expect(await agents.agentSiteFor('tok-handed')).toMatchObject({ code: 'unauthorized', status: 401 });
  });

  test('subscribing spends the token too', async () => {
    expect(await create('bought')).toEqual({ ok: true });
    await store.changePlan('bought', () => ({ state: 'active', subscriptionId: 'sub_1' }));
    expect(await agents.agentSiteFor('tok-bought')).toMatchObject({ code: 'unauthorized', status: 401 });
    expect((await store.getShow('bought'))?.claimToken).toBeNull();
  });

  test('an edit that is fine is saved, and names nothing wrong', async () => {
    expect(await create('edited')).toEqual({ ok: true });
    const show = (await agents.agentSiteFor('tok-edited')) as Show;
    const saved = await agents.patchAgentSettings(show, { blurb: 'Five minutes of silence.' }, 'https://studio.example');
    expect(saved).toMatchObject({ problems: [], title: 'Fixture' });
    expect((await store.getShow('edited'))?.draft.blurb).toBe('Five minutes of silence.');
  });

  test('two edits at once to different settings are both kept', async () => {
    expect(await create('both')).toEqual({ ok: true });
    const read = (await agents.agentSiteFor('tok-both')) as Show;
    // Both have read the draft before either writes.
    const answers = await Promise.all([
      agents.patchAgentSettings(read, { blurb: 'First.' }, 'https://studio.example'),
      agents.patchAgentSettings(read, { description: 'Second.' }, 'https://studio.example')
    ]);
    expect(answers).toMatchObject([{ settings: { blurb: 'First.' } }, { settings: { description: 'Second.' } }]);
    expect((await store.getShow('both'))?.draft).toMatchObject({ blurb: 'First.', description: 'Second.' });
  });

  test('the newest preview is the one answered with, though an older one never finished', async () => {
    expect(await create('stuck-build')).toEqual({ ok: true });
    const preview = (id: string, state: 'building' | 'ready', minutesAgo: number) => {
      const createdAt = new Date(NOW - minutesAgo * MINUTE);
      return { id, showId: 'stuck-build', state, payload: { id, target: 'preview' as const, startedAt: createdAt.toISOString(), url: `https://${id}.example` }, countedFor: HOUSE_ACCOUNT.id, createdAt, updatedAt: createdAt };
    };
    await db.insert(t.deployment).values([preview('older', 'building', 30), preview('newer', 'ready', 5)]);
    const show = (await agents.agentSiteFor('tok-stuck-build')) as Show;
    expect((await agents.siteAnswer(show, 'https://studio.example')).preview).toEqual({ state: 'ready', url: 'https://newer.example' });
  });

  test('an address that is not http or https is refused, by field', async () => {
    expect(await create('checked')).toEqual({ ok: true });
    const show = (await agents.agentSiteFor('tok-checked')) as Show;
    const refused = await agents.patchAgentSettings(
      show,
      { people: [{ id: 'ada', name: 'Ada', bio: '', photo: 'javascript:bad', hosting: {}, exceptions: {} }] },
      'https://studio.example'
    );
    expect(refused).toMatchObject({
      code: 'invalid_settings',
      fields: [{ field: 'people.ada.photo', message: 'Use a web address starting with https://' }]
    });
  });

  test('a field that is not a setting is named back, not dropped', async () => {
    expect(await create('named')).toEqual({ ok: true });
    const show = (await agents.agentSiteFor('tok-named')) as Show;
    const refused = await agents.patchAgentSettings(show, { tagline: 'oops' } as never, 'https://studio.example');
    expect(refused).toMatchObject({ code: 'invalid_settings', fields: [{ field: 'tagline' }] });
  });
});

describe('builds an agent starts', () => {
  /** `n` previews counted for `countedFor`, each `minutesAgo`. */
  async function previews(showId: string, countedFor: string, n: number, minutesAgo = 5) {
    const createdAt = new Date(NOW - minutesAgo * MINUTE);
    for (let i = 0; i < n; i++) {
      const id = `${showId}-d${i}-${countedFor}`;
      await db.insert(t.deployment).values({
        id,
        showId,
        state: 'ready',
        payload: { id, target: 'preview', url: `https://${id}.example` },
        countedFor,
        createdAt,
        updatedAt: createdAt
      });
    }
  }

  test('they do not use up what signed-in people may build', async () => {
    expect(await create('agent-site')).toEqual({ ok: true });
    await previews('agent-site', HOUSE_ACCOUNT.id, limits.TRIAL_PREVIEWS_PER_HOUR);
    const mine = showFor('ada-show', 'ada');
    await store.saveShow(mine);
    await db.update(t.show).set({ createdBy: 'ada' }).where(eq(t.show.id, 'ada-show'));
    expect(await limits.canPreview({ id: 'ada', email: 'ada@example.com' }, mine, NOW)).toEqual({ ok: true });
  });

  test('and the agents have a cap of their own', async () => {
    expect(await create('busy')).toEqual({ ok: true });
    const site = (await store.getShow('busy'))!;
    await previews('busy', HOUSE_ACCOUNT.id, limits.BUILDS_WITHOUT_ACCOUNT_PER_HOUR);
    expect(await limits.canPreview(agents.houseAccount, site, NOW)).toMatchObject({ ok: false });
  });

  test('which counts rebuilds apart from first previews', async () => {
    const shows = Array.from({ length: 10 }, (_, i) => `new-${i}`);
    // Each from its own client, so no client's cap on sites is reached.
    for (const id of [...shows, 'many', 'again']) expect(await create(id, id)).toEqual({ ok: true });
    for (const id of shows) await previews(id, HOUSE_ACCOUNT.id, 1);
    await previews('again', HOUSE_ACCOUNT.id, 1, 2 * 60);
    const rebuildSlots = limits.BUILDS_WITHOUT_ACCOUNT_PER_HOUR - limits.BUILDS_KEPT_FOR_FIRST_PREVIEWS;
    // One first preview and these rebuilds: one rebuild slot is left.
    await previews('many', HOUSE_ACCOUNT.id, rebuildSlots);
    const site = (await store.getShow('again'))!;
    expect(await limits.startPreview(agents.houseAccount, site, NOW)).toMatchObject({ ok: true });
    await db.update(t.deployment).set({ state: 'ready' });
    expect(await limits.startPreview(agents.houseAccount, site, NOW + 1)).toMatchObject({ ok: false });
  });

  test('which keeps room for the first preview of every site made in the hour', async () => {
    for (const id of ['many', 'again', 'first']) expect(await create(id)).toEqual({ ok: true });
    await previews('again', HOUSE_ACCOUNT.id, 1);
    await previews('many', HOUSE_ACCOUNT.id, limits.BUILDS_WITHOUT_ACCOUNT_PER_HOUR - limits.BUILDS_KEPT_FOR_FIRST_PREVIEWS + 1);
    const site = async (id: string) => (await store.getShow(id))!;
    expect(await limits.startPreview(agents.houseAccount, await site('again'), NOW)).toMatchObject({ ok: false });
    expect(await limits.startPreview(agents.houseAccount, await site('first'), NOW)).toMatchObject({ ok: true });
  });
});

describe('sites nobody claims', () => {
  const twoWeeksOn = () => NOW + (limits.UNCLAIMED_SITE_DAYS + 1) * DAY;

  /** An agent site with a hosting project, as its first preview leaves it. */
  async function hosted(id: string) {
    expect(await create(id)).toEqual({ ok: true });
    const projectId = await platform.hosting.ensureProject({ slug: id, createdAt: new Date() }, async () => true);
    await store.updateShow(id, { projectId });
    await madeAt(id, NOW);
    return projectId;
  }

  test('go after two weeks, project first, and free their address', async () => {
    const projectId = await hosted('old');
    const deleted = vi.spyOn(platform.hosting, 'deleteProject');
    expect(await expire.expireUnclaimedSites(twoWeeksOn())).toEqual(['old']);
    expect(deleted).toHaveBeenCalledWith(expect.objectContaining({ slug: 'old', projectId }), expect.any(Function));
    expect(await store.getShowBySlug('old')).toBeUndefined();
  });

  test('a younger one stays', async () => {
    await hosted('young');
    expect(await expire.expireUnclaimedSites(NOW + 13 * DAY)).toEqual([]);
    expect(await store.getShowBySlug('young')).toBeDefined();
  });

  test('a claimed one stays, however old', async () => {
    await hosted('claimed');
    expect(await claim('claimed', 'ada')).toMatchObject({ ownerId: 'ada' });
    const deleted = vi.spyOn(platform.hosting, 'deleteProject');
    expect(await expire.expireUnclaimedSites(twoWeeksOn())).toEqual([]);
    expect(deleted).not.toHaveBeenCalled();
    expect(await store.getShowBySlug('claimed')).toBeDefined();
  });

  test('one being claimed right now is left for the next pass, project and all', async () => {
    await hosted('claiming');
    // handOver holds the domain lock across the claim.
    await store.takeLock('domain', 'claiming', 'handing-over');
    const deleted = vi.spyOn(platform.hosting, 'deleteProject');
    expect(await expire.expireUnclaimedSites(twoWeeksOn())).toEqual([]);
    expect(deleted).not.toHaveBeenCalled();
    expect(await store.getShowBySlug('claiming')).toBeDefined();
  });

  test('a claim that lands between the list and the locks keeps the site', async () => {
    await hosted('raced');
    const sites = store.expiredUnclaimedSites;
    let listed = 0;
    vi.spyOn(store, 'expiredUnclaimedSites').mockImplementation(async (houseId, before, id) => {
      const found = await sites(houseId, before, id);
      // The claim lands after the pass has listed the site and before it reads it again.
      if (listed++ === 0) await claim('raced', 'ada');
      return found;
    });
    const deleted = vi.spyOn(platform.hosting, 'deleteProject');
    expect(await expire.expireUnclaimedSites(twoWeeksOn())).toEqual([]);
    expect(deleted).not.toHaveBeenCalled();
    expect(await store.getShow('raced')).toMatchObject({ ownerId: 'ada' });
  });

  test('a project that will not go leaves the row for the next pass', async () => {
    await hosted('stuck');
    vi.spyOn(platform.hosting, 'deleteProject').mockRejectedValueOnce(new Error('Vercel is down'));
    expect(await expire.expireUnclaimedSites(twoWeeksOn())).toEqual([]);
    expect(await store.getShowBySlug('stuck')).toBeDefined();
    // The next pass, once the host answers, finishes it.
    expect(await expire.expireUnclaimedSites(twoWeeksOn())).toEqual(['stuck']);
    expect(await store.getShowBySlug('stuck')).toBeUndefined();
  });

  test('one half removed cannot be claimed, so nobody is handed a site whose project is gone', async () => {
    await hosted('half');
    await madeAt('half', NOW - (limits.UNCLAIMED_SITE_DAYS + 1) * DAY);
    vi.spyOn(store, 'deleteUnclaimedShow').mockRejectedValueOnce(new Error('The database is down'));
    expect(await expire.expireUnclaimedSites(NOW)).toEqual([]);
    expect(await store.getShowByClaimToken('tok-half')).toBeUndefined();
    expect(await claim('half', 'ada')).toBeUndefined();
    expect(await agents.agentSiteFor('tok-half')).toMatchObject({ code: 'unauthorized' });
    // The next pass finishes what is left.
    expect(await expire.expireUnclaimedSites(NOW)).toEqual(['half']);
  });

  test('a slow host does not hold up the rest of the hourly run', async () => {
    for (const id of ['slow', 'later']) await hosted(id);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(NOW);
    vi.spyOn(platform.hosting, 'deleteProject').mockImplementation(async () => {
      clock.mockReturnValue(NOW + 5 * MINUTE);
    });
    expect((await expire.expireUnclaimedSites(twoWeeksOn())).length).toBe(1);
  });

  test('sites that fail slowly every time do not keep the others from their turn', async () => {
    for (const [i, id] of ['stuck', 'waiting'].entries()) {
      await hosted(id);
      await madeAt(id, NOW - (limits.UNCLAIMED_SITE_DAYS + 5 - i) * DAY);
    }
    const clock = vi.spyOn(Date, 'now').mockReturnValue(NOW);
    vi.spyOn(platform.hosting, 'deleteProject').mockImplementation(async ({ slug }) => {
      clock.mockReturnValue(Date.now() + 5 * MINUTE);
      if (slug === 'stuck') throw new Error('Vercel timed out');
    });
    const gone = [];
    for (const hour of [0, 1]) gone.push(...(await expire.expireUnclaimedSites(NOW + hour * 60 * MINUTE)));
    expect(gone).toEqual(['waiting']);
  });

  test('a paid one is never expired', async () => {
    await hosted('paid');
    await store.changePlan('paid', () => ({ state: 'active', subscriptionId: 'sub_1' }));
    expect(await expire.expireUnclaimedSites(twoWeeksOn())).toEqual([]);
    expect(await store.getShowBySlug('paid')).toBeDefined();
  });

  test('a person’s own trial show is never expired', async () => {
    const mine = showFor('mine', 'ada');
    await store.saveShow(mine);
    await db.update(t.show).set({ createdBy: 'ada', createdAt: new Date(NOW - 100 * DAY) }).where(eq(t.show.id, 'mine'));
    await store.setClaimToken('mine', 'ada', 'tok-mine');
    expect(await expire.expireUnclaimedSites(twoWeeksOn())).toEqual([]);
    expect(await store.getShowBySlug('mine')).toBeDefined();
  });
});

describe('creating a site through the API', () => {
  const feed = {
    url: 'https://example.com/feed.xml',
    title: 'Fixture',
    description: 'A show.',
    people: [],
    fingerprint: 'f'
  };
  const uuid = () => crypto.randomUUID();
  const request = (ip = '203.0.113.7') => new Request('https://studio.example/api/v1/sites', { headers: { 'x-forwarded-for': ip } });

  /** Creates through the public path, with the feed read stubbed out. */
  const create = (body: { show: string; slug?: string; idempotencyKey: string }, ip?: string) =>
    agents.createAgentSite({ appleId: undefined, ...body }, request(ip), 'https://studio.example');

  beforeEach(() => {
    found.mockResolvedValue({ ok: true, feed });
  });

  test('an Idempotency-Key that is not a random UUID is refused, before any feed is read', async () => {
    const refused = await create({ show: feed.url, idempotencyKey: 'create-my-show' });
    expect(refused).toMatchObject({ code: 'bad_request', status: 400 });
    expect((refused as { message: string }).message).toContain('UUID');
    expect(found).not.toHaveBeenCalled();
    // Nor one that is a UUID in shape but not in substance.
    expect(await create({ show: feed.url, idempotencyKey: '00000000-0000-0000-0000-000000000000' })).toMatchObject({
      code: 'bad_request'
    });
  });

  test('a retry of the same request answers with the site it already made', async () => {
    const key = uuid();
    const made = (await create({ show: feed.url, slug: 'retried', idempotencyKey: key })) as Record<string, any>;
    expect(made.address.slug).toBe('retried');
    const again = (await create({ show: feed.url, slug: 'retried', idempotencyKey: key })) as Record<string, any>;
    expect(again.token).toBe(made.token);
    expect((await store.showsOf(HOUSE_ACCOUNT.id)).length).toBe(1);
  });

  test('two tries at once both get the one site', async () => {
    const body = { show: feed.url, slug: 'at-once', idempotencyKey: uuid() };
    let first: Record<string, any> | undefined;
    // The other try lands while this one is reading the feed.
    found.mockImplementationOnce(async () => {
      first = (await create(body)) as Record<string, any>;
      return { ok: true, feed };
    });
    const second = (await create(body)) as Record<string, any>;
    expect(first?.token).toBeTruthy();
    expect(second.token).toBe(first?.token);
  });

  test('a try refused for room gets the site its twin just made with the last of it', async () => {
    const body = { show: feed.url, slug: 'last-room', idempotencyKey: uuid() };
    let first: Record<string, any> | undefined;
    vi.spyOn(limits, 'roomForAnotherSite').mockImplementationOnce(async () => {
      first = (await create(body)) as Record<string, any>;
      return { ok: false, message: 'Too many sites.', retryAfterSeconds: 3600 } as never;
    });
    const second = (await create(body)) as Record<string, any>;
    expect(first?.token).toBeTruthy();
    expect(second.token).toBe(first?.token);
  });

  test('a try that loses to one already claimed learns nothing about the site', async () => {
    const body = { show: feed.url, slug: 'claimed-first', idempotencyKey: uuid() };
    found.mockImplementationOnce(async () => {
      await create(body);
      const row = await store.getShowBySlug('claimed-first');
      await store.takeLock('domain', row!.id, 'claiming');
      await store.claimShow(row!.claimToken!, 'ada', 'claiming');
      return { ok: true, feed };
    });
    const late = await create(body);
    expect(late).toMatchObject({ code: 'duplicate_request', status: 409 });
    expect(JSON.stringify(late)).not.toContain('claimed-first');
  });

  test('one that was claimed and then deleted holds its address and its key while its row stays', async () => {
    const key = uuid();
    await create({ show: feed.url, slug: 'let-go', idempotencyKey: key });
    const { id, claimToken } = (await store.getShowBySlug('let-go'))!;
    await store.takeLock('domain', id, 'claiming');
    await store.claimShow(claimToken!, 'ada', 'claiming');
    expect(await store.markDeleted(id, 'ada')).toBe(true);
    await store.emptyDeletedShow(id);
    expect(await store.getShowBySlug('let-go')).toBeUndefined();
    const other = { show: feed.url, slug: 'let-go', idempotencyKey: uuid() };
    expect(await create(other)).toMatchObject({ code: 'address_taken', status: 409 });
    expect(await create({ ...other, idempotencyKey: key })).toMatchObject({ code: 'duplicate_request', status: 409 });
    // Nor does the expiry pass take a deleted one for a site nobody claimed.
    await madeAt(id, NOW);
    expect(await expire.expireUnclaimedSites(NOW + 15 * DAY)).toEqual([]);
  });

  test('a retry from another address still finds it: a hosted assistant may move', async () => {
    const key = uuid();
    const made = (await create({ show: feed.url, slug: 'moved', idempotencyKey: key }, '203.0.113.7')) as Record<string, any>;
    const again = (await create({ show: feed.url, slug: 'moved', idempotencyKey: key }, '198.51.100.9')) as Record<string, any>;
    expect(again.token).toBe(made.token);
  });

  test('the same key for a different show makes its own site, and leaks nothing', async () => {
    const key = uuid();
    const mine = (await create({ show: feed.url, slug: 'mine', idempotencyKey: key })) as Record<string, any>;
    found.mockResolvedValue({ ok: true, feed: { ...feed, url: 'https://other.example/feed.xml', title: 'Other' } });
    const theirs = (await create({ show: 'https://other.example/feed.xml', slug: 'theirs', idempotencyKey: key })) as Record<
      string,
      any
    >;
    expect(theirs.token).toBeTruthy();
    expect(theirs.token).not.toBe(mine.token);
    expect((await store.showsOf(HOUSE_ACCOUNT.id)).length).toBe(2);
  });

  test('a replay long after the creation is refused, and says nothing about the site', async () => {
    const key = uuid();
    const made = (await create({ show: feed.url, slug: 'stale', idempotencyKey: key })) as Record<string, any>;
    await madeAt((await store.getShowBySlug('stale'))!.id, Date.now() - 20 * MINUTE);
    const late = (await create({ show: feed.url, slug: 'stale', idempotencyKey: key })) as Record<string, any>;
    expect(late.code).toBe('duplicate_request');
    expect(JSON.stringify(late)).not.toContain(made.token);
    expect(JSON.stringify(late)).not.toContain('stale');
  });

  test('looking a show up is capped per address, and for everyone', async () => {
    const mine = 'client-of-mine';
    for (let n = 0; n < limits.LOOKUPS_PER_CLIENT_PER_HOUR; n++) {
      expect(await limits.canLookUpShow(mine)).toEqual({ ok: true });
    }
    expect(await limits.canLookUpShow(mine)).toMatchObject({ ok: false });
    // Another address has its own allowance, until everyone's runs out.
    expect(await limits.canLookUpShow('someone-else')).toEqual({ ok: true });
  });

  test('a creation is refused before the feed is read once lookups run out', async () => {
    // Spend this client's lookups without making anything.
    const client = agents.clientOf(request('203.0.113.7'));
    for (let n = 0; n <= limits.LOOKUPS_PER_CLIENT_PER_HOUR; n++) await limits.canLookUpShow(client);
    const reads = found.mock.calls.length;
    expect(await create({ show: feed.url, idempotencyKey: uuid() })).toMatchObject({ code: 'rate_limited' });
    expect(found.mock.calls.length).toBe(reads);
  });

  test('a creation is refused before the feed is read once the caps are full', async () => {
    for (let n = 0; n < limits.SITES_PER_CLIENT_PER_HOUR; n++) {
      expect(await create({ show: feed.url, slug: `full-${n}`, idempotencyKey: uuid() })).not.toMatchObject({
        code: 'rate_limited'
      });
    }
    const reads = found.mock.calls.length;
    expect(await create({ show: feed.url, idempotencyKey: uuid() })).toMatchObject({ code: 'rate_limited' });
    expect(found.mock.calls.length).toBe(reads);
  });

  test('settings that would make the site’s draft too big are refused', async () => {
    await create({ show: feed.url, slug: 'big', idempotencyKey: uuid() });
    const site = (await agents.agentSiteFor((await store.getShowBySlug('big'))!.claimToken!)) as Show;
    const refused = await agents.patchAgentSettings(site, { description: 'x'.repeat(200_000) }, 'https://studio.example');
    expect(refused).toMatchObject({ code: 'invalid_settings' });
    expect((refused as { message: string }).message).toContain('too big');
    expect((await store.getShow(site.id))?.draft.description).toBe('A show.');
  });
});
