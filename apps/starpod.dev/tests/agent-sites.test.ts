// Sites an agent makes with no account: what the caps allow, what a retry
// does, what the site token reaches, and what the hourly pass removes.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

import { HOUSE_ACCOUNT } from '../src/server/house-account';
import { hue, type Plan, type Show, type ShowSettings } from '../src/server/model';

let agents: typeof import('../src/server/agents');
let expire: typeof import('../src/server/expire-agent-sites');
let limits: typeof import('../src/server/limits');
let store: typeof import('../src/server/db/store');
let db: typeof import('../src/server/db').db;
let t: typeof import('../src/server/db/schema');
let platform: typeof import('../src/server/platform').platform;

const NOW = Date.parse('2026-12-18T12:00:00.000Z');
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
  expire = await import('../src/server/expire-agent-sites');
  ({ platform } = await import('../src/server/platform'));
});

beforeEach(async () => {
  vi.restoreAllMocks();
  await db.delete(t.deployment);
  await db.delete(t.show);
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

/** Creates an agent site and answers with the verdict, as addAgentShow does. */
const create = (id: string, client = 'c1', now = NOW) =>
  limits.addAgentShow(showFor(id, HOUSE_ACCOUNT.id), stamp(id, client), now);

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
    for (let n = 0; n < limits.AGENT_SITES_PER_CLIENT_PER_HOUR; n++) expect(await create(`s${n}`)).toEqual({ ok: true });
    expect(await create('over')).toMatchObject({ ok: false, cap: 'client-hour' });
    // Another client has its own allowance.
    expect(await create('other', 'c2')).toEqual({ ok: true });
    // An hour on, the first ones no longer count.
    for (let n = 0; n < limits.AGENT_SITES_PER_CLIENT_PER_HOUR; n++) await madeAt(`s${n}`, NOW - 2 * HOUR);
    expect(await create('later')).toEqual({ ok: true });
  });

  test('and twenty a day', async () => {
    for (let n = 0; n < limits.AGENT_SITES_PER_CLIENT_PER_DAY; n++) {
      expect(await create(`s${n}`)).toEqual({ ok: true });
      await madeAt(`s${n}`, NOW - (n + 2) * 65 * MINUTE);
    }
    expect(await create('over')).toMatchObject({ ok: false, cap: 'client-day' });
  });

  test('every agent together gets twenty an hour', async () => {
    for (let n = 0; n < limits.AGENT_SITES_PER_HOUR; n++) {
      expect(await create(`s${n}`, `client-${n}`)).toEqual({ ok: true });
    }
    expect(await create('over', 'fresh')).toMatchObject({ ok: false, cap: 'all-hour' });
  });

  test('unclaimed sites are capped in all, and claiming one makes room', async () => {
    const was = limits.AGENT_SITES_UNCLAIMED;
    // Fill the all-time cap with sites made long ago, so only that cap bites.
    for (let n = 0; n < was; n++) {
      await store.createAgentShowWithin(showFor(`s${n}`, HOUSE_ACCOUNT.id), stamp(`s${n}`, `c${n}`), {
        perClientHour: 9, perClientDay: 9, perHour: was + 1, unclaimed: was + 1,
        hourAgo: new Date(NOW - HOUR), dayAgo: new Date(NOW - DAY)
      });
      await madeAt(`s${n}`, NOW - 2 * DAY);
    }
    expect(await create('over', 'fresh')).toMatchObject({ ok: false, cap: 'unclaimed' });
    await claim('s0', 'ada');
    expect(await create('after', 'fresh')).toEqual({ ok: true });
  });
});

describe('retrying a creation whose answer was lost', () => {
  test('the same key answers with the site it already made', async () => {
    expect(await create('first')).toEqual({ ok: true });
    const again = await store.showByAgentKey(stamp('first').key);
    expect(again?.slug).toBe('first');
    expect(again?.claimToken).toBe('tok-first');
    // Only one site, and only one of the client's allowance spent.
    expect((await store.showsOf(HOUSE_ACCOUNT.id)).length).toBe(1);
  });

  test('a second creation with a key already used is refused, not silently doubled', async () => {
    expect(await create('first')).toEqual({ ok: true });
    const clash = { ...showFor('second', HOUSE_ACCOUNT.id), slug: 'second' };
    expect(await limits.addAgentShow(clash, { ...stamp('first'), claimToken: 'tok-second' }, NOW)).toMatchObject({
      ok: false,
      cap: 'taken'
    });
    expect(await store.getShowBySlug('second')).toBeUndefined();
  });

  test('another client sending the same key gets a site of its own', async () => {
    expect(await create('mine')).toEqual({ ok: true });
    const theirs = showFor('theirs', HOUSE_ACCOUNT.id);
    expect(await limits.addAgentShow(theirs, { key: 'c2:mine', client: 'c2', claimToken: 'tok-theirs' }, NOW)).toEqual({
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
    await previews('busy', HOUSE_ACCOUNT.id, limits.AGENT_BUILDS_PER_HOUR);
    expect(await limits.canPreview(agents.houseAccount, site, NOW)).toMatchObject({ ok: false });
  });
});

describe('sites nobody claims', () => {
  const twoWeeksOn = () => NOW + (limits.AGENT_SITE_DAYS + 1) * DAY;

  /** An agent site with a hosting project, as its first preview leaves it. */
  async function hosted(id: string) {
    expect(await create(id)).toEqual({ ok: true });
    const projectId = await platform.hosting.ensureProject(id, async () => true);
    await store.updateShow(id, { projectId });
    await madeAt(id, NOW);
    return projectId;
  }

  test('go after two weeks, project first, and free their address', async () => {
    const projectId = await hosted('old');
    const deleted = vi.spyOn(platform.hosting, 'deleteProject');
    expect(await expire.expireAgentSites(twoWeeksOn())).toEqual(['old']);
    expect(deleted).toHaveBeenCalledWith(expect.objectContaining({ slug: 'old', projectId }), expect.any(Function));
    expect(await store.getShowBySlug('old')).toBeUndefined();
  });

  test('a younger one stays', async () => {
    await hosted('young');
    expect(await expire.expireAgentSites(NOW + 13 * DAY)).toEqual([]);
    expect(await store.getShowBySlug('young')).toBeDefined();
  });

  test('a claimed one stays, however old', async () => {
    await hosted('claimed');
    expect(await claim('claimed', 'ada')).toMatchObject({ ownerId: 'ada' });
    const deleted = vi.spyOn(platform.hosting, 'deleteProject');
    expect(await expire.expireAgentSites(twoWeeksOn())).toEqual([]);
    expect(deleted).not.toHaveBeenCalled();
    expect(await store.getShowBySlug('claimed')).toBeDefined();
  });

  test('one being claimed right now is left for the next pass, project and all', async () => {
    await hosted('claiming');
    // handOver holds the domain lock across the claim.
    await store.takeLock('domain', 'claiming', 'handing-over');
    const deleted = vi.spyOn(platform.hosting, 'deleteProject');
    expect(await expire.expireAgentSites(twoWeeksOn())).toEqual([]);
    expect(deleted).not.toHaveBeenCalled();
    expect(await store.getShowBySlug('claiming')).toBeDefined();
  });

  test('a claim that lands between the list and the locks keeps the site', async () => {
    await hosted('raced');
    const sites = store.expiredAgentSites;
    let listed = 0;
    vi.spyOn(store, 'expiredAgentSites').mockImplementation(async (houseId, before, id) => {
      const found = await sites(houseId, before, id);
      // The claim lands after the pass has listed the site and before it reads it again.
      if (listed++ === 0) await claim('raced', 'ada');
      return found;
    });
    const deleted = vi.spyOn(platform.hosting, 'deleteProject');
    expect(await expire.expireAgentSites(twoWeeksOn())).toEqual([]);
    expect(deleted).not.toHaveBeenCalled();
    expect(await store.getShow('raced')).toMatchObject({ ownerId: 'ada' });
  });

  test('a project that will not go leaves the row for the next pass', async () => {
    await hosted('stuck');
    vi.spyOn(platform.hosting, 'deleteProject').mockRejectedValueOnce(new Error('Vercel is down'));
    expect(await expire.expireAgentSites(twoWeeksOn())).toEqual([]);
    expect(await store.getShowBySlug('stuck')).toBeDefined();
    // The next pass, once the host answers, finishes it.
    expect(await expire.expireAgentSites(twoWeeksOn())).toEqual(['stuck']);
    expect(await store.getShowBySlug('stuck')).toBeUndefined();
  });

  test('a paid one is never expired', async () => {
    await hosted('paid');
    await store.changePlan('paid', () => ({ state: 'active', subscriptionId: 'sub_1' }));
    expect(await expire.expireAgentSites(twoWeeksOn())).toEqual([]);
    expect(await store.getShowBySlug('paid')).toBeDefined();
  });

  test('a person’s own trial show is never expired', async () => {
    const mine = showFor('mine', 'ada');
    await store.saveShow(mine);
    await db.update(t.show).set({ createdBy: 'ada', createdAt: new Date(NOW - 100 * DAY) }).where(eq(t.show.id, 'mine'));
    await store.setClaimToken('mine', 'ada', 'tok-mine');
    expect(await expire.expireAgentSites(twoWeeksOn())).toEqual([]);
    expect(await store.getShowBySlug('mine')).toBeDefined();
  });
});
