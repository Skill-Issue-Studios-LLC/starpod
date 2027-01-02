import { beforeAll, describe, expect, test, vi } from 'vitest';

import { hue, type Show } from '../src/server/model';

let store: typeof import('../src/server/db/store');

beforeAll(async () => {
  process.env.TURSO_DATABASE_URL = ':memory:';
  const { db } = await import('../src/server/db');
  const { migrate } = await import('drizzle-orm/libsql/migrator');
  await migrate(db, { migrationsFolder: 'drizzle' });
  const { user } = await import('../src/server/db/schema');
  await db.insert(user).values([
    { id: 'u1', name: 'Ada', email: 'ada@example.com' },
    { id: 'u2', name: 'Grace', email: 'grace@example.com' },
    { id: 'u3', name: 'Alan', email: 'alan@example.com' }
  ]);
  store = await import('../src/server/db/store');
});

const show: Show = {
  id: 's1',
  ownerId: 'u1',
  slug: 'fixture',
  feed: {
    url: 'https://example.com/feed.xml',
    title: 'Fixture',
    description: 'A show.',
    people: [],
    fingerprint: 'guid-1:1'
  },
  draft: {
    blurb: 'A show.',
    description: 'A show.',
    people: [],
    sponsors: [],
    platforms: {},
    rssFeed: 'https://example.com/feed.xml',
    theme: { accent: hue(292), mode: 'system' },
    analytics: true,
  },
  published: null,
  publication: null,
  projectId: null,
  claimToken: null,
  plan: { state: 'active', subscriptionId: 'sub_1' }
};

test('a show comes back as it went in', async () => {
  await store.saveShow(show);
  expect(await store.getShow('s1')).toEqual(show);
  await store.saveShow({ ...show, plan: { state: 'canceled', subscriptionId: 'sub_1' } });
  expect((await store.showsOf('u1'))[0].plan).toEqual({ state: 'canceled', subscriptionId: 'sub_1' });
});

test('an update writes only its own fields', async () => {
  await store.saveShow(show);
  // Billing cancels while a deploy holds the older, active show.
  await store.changePlan('s1', () => ({ state: 'canceled', subscriptionId: 'sub_1' }));
  await store.updateShow('s1', { projectId: 'prj_1' });
  expect(await store.getShow('s1')).toEqual({
    ...show,
    projectId: 'prj_1',
    plan: { state: 'canceled', subscriptionId: 'sub_1' }
  });
});

test('builds are numbered in order, and only the newest publishes', async () => {
  await store.saveShow(show);
  const [a, b] = [await store.nextBuildSeq('s1'), await store.nextBuildSeq('s1')];
  expect(b).toBeGreaterThan(a);
  const publish = (seq: number, build: number, siteUrl = 'https://x') =>
    store.publishIfNewer('s1', { seq, build, settings: { ...show.draft, blurb: `v${seq}` }, siteUrl, fingerprint: `f${build}` });
  expect(await publish(b, b)).toBe(true);
  expect(await publish(a, a)).toBe(false);
  // Rebuilds of the same settings: a later build updates the address, an earlier one does not.
  expect(await publish(b, b + 2, 'https://later')).toBe(true);
  expect(await publish(b, b + 1, 'https://earlier')).toBe(false);
  expect(await store.getShow('s1')).toMatchObject({
    published: { blurb: `v${b}` },
    publication: { seq: b, build: b + 2, siteUrl: 'https://later' },
    feed: { fingerprint: `f${b + 2}` }
  });
});

test('a plan change starts again when another lands first', async () => {
  await store.saveShow(show);
  const seen: string[] = [];
  let meanwhile: Promise<void> | undefined;
  await store.changePlan('s1', (plan) => {
    seen.push(plan.state);
    // Another webhook cancels between this one's read and its write.
    meanwhile ??= store.saveShow({ ...show, plan: { state: 'canceled', subscriptionId: 'sub_1' } });
    return plan.state === 'active' ? { ...plan, state: 'past_due' } : plan;
  });
  await meanwhile;
  expect(seen).toEqual(['active', 'canceled']);
  expect((await store.getShow('s1'))?.plan).toEqual({ state: 'canceled', subscriptionId: 'sub_1' });
});

test('deployments and domains come back as their unions', async () => {
  await store.saveDeployment('s1', {
    state: 'building',
    id: 'd1',
    target: 'preview',
    startedAt: '2026-12-08T00:00:00.000Z'
  });
  await store.moveDeployment('d1', 'building', {
    state: 'ready',
    id: 'd1',
    target: 'preview',
    url: 'https://d1.example'
  });
  expect(await store.deploymentsOf('s1')).toEqual([
    { state: 'ready', id: 'd1', target: 'preview', url: 'https://d1.example' }
  ]);

  const records = [{ type: 'A' as const, name: '@', value: '76.76.21.21' }];
  await store.addDomain('s1', 'fixture.fm', { state: 'awaiting_dns', records });
  expect(await store.getDomain('fixture.fm')).toEqual({
    name: 'fixture.fm',
    showId: 's1',
    since: expect.any(Date),
    domain: { state: 'awaiting_dns', records }
  });
});

test('a build changes only from the state it was read in', async () => {
  await store.saveShow({ ...show, id: 'moves', slug: 'moves' });
  const build = { id: 'd2', target: 'preview' } as const;
  const ready = { ...build, state: 'ready', url: 'https://d2.example' } as const;
  const failed = { ...build, state: 'error', message: 'm' } as const;
  await store.saveDeployment('moves', { ...build, state: 'building', startedAt: '2026-12-08T00:00:00.000Z' });
  expect(await store.moveDeployment('d2', 'building', ready)).toBe(true);
  expect(await store.moveDeployment('d2', 'building', failed)).toBe(false);
  await expect(store.saveDeployment('moves', failed)).rejects.toThrow();
  expect(await store.deploymentsOf('moves')).toEqual([ready]);
  await store.deleteDeployment('d2');
  expect(await store.moveDeployment('d2', 'building', failed)).toBe(false);
  expect(await store.getDeployment('d2')).toBeUndefined();
});

describe('claim links', () => {
  const trial: Show = { ...show, id: 'claimed', slug: 'claimed', plan: { state: 'trial' } };
  /** Claims holding the show's domain lock, as handOver does. */
  const claim = async (token: string, ownerId: string) => {
    await store.takeLock('domain', 'claimed', 'claiming');
    return store.claimShow(token, ownerId, 'claiming');
  };

  test('a claim hands the show over once, and spends the link', async () => {
    await store.saveShow(trial);
    await store.setClaimToken('claimed', 'u1', 'tok-once');
    expect((await store.getShowByClaimToken('tok-once'))?.id).toBe('claimed');

    const [first, second] = await Promise.all([claim('tok-once', 'u2'), claim('tok-once', 'u3')]);
    // Exactly one of two claims at once gets the show.
    expect([first, second].filter(Boolean)).toHaveLength(1);
    const winner = first ? 'u2' : 'u3';
    expect(first ?? second).toMatchObject({ id: 'claimed', ownerId: winner, claimToken: null });
    expect(await store.getShow('claimed')).toMatchObject({ ownerId: winner, claimToken: null });

    // The same link again gets nothing.
    expect(await claim('tok-once', 'u1')).toBeUndefined();
    expect(await store.getShowByClaimToken('tok-once')).toBeUndefined();
    expect((await store.getShow('claimed'))?.ownerId).toBe(winner);
  });

  test('a show that subscribed meanwhile cannot be claimed', async () => {
    // A token left on a paid show (written whole, as no plan change would leave it).
    await store.saveShow({ ...trial, claimToken: 'tok-paid', plan: { state: 'active', subscriptionId: 'sub_2' } });
    expect(await store.getShowByClaimToken('tok-paid')).toBeUndefined();
    expect(await claim('tok-paid', 'u2')).toBeUndefined();
    expect((await store.getShow('claimed'))?.ownerId).toBe('u1');
  });

  test('subscribing spends the link', async () => {
    await store.saveShow({ ...trial, claimToken: 'tok-sub' });
    await store.changePlan('claimed', () => ({ state: 'active', subscriptionId: 'sub_3' }));
    expect(await store.getShowByClaimToken('tok-sub')).toBeUndefined();
    expect(await store.getShow('claimed')).toMatchObject({ ownerId: 'u1', claimToken: null });
  });

  test('the former owner’s late writes change nothing after a claim', async () => {
    await store.saveShow({ ...trial, claimToken: 'tok-handover' });
    expect(await claim('tok-handover', 'u2')).toBeDefined();
    // The new owner puts out a link of their own.
    expect(await store.setClaimToken('claimed', 'u2', 'tok-successor')).toBe(true);

    // Requests u1 sent before the claim, landing after it.
    expect(await store.setClaimToken('claimed', 'u1', 'tok-former')).toBe(false);
    expect(await store.setClaimToken('claimed', 'u1', null)).toBe(false);
    expect(await store.saveDraft('claimed', 'u1', { ...trial.draft, blurb: 'Stale.' })).toBe(false);
    expect(await store.changePlan('claimed', () => ({ state: 'active', subscriptionId: 'sub_u1' }), 'u1')).toBe(false);
    expect(
      await store.reservePreview({ id: 'dep_u1', showId: 'claimed', ownerId: 'u1', countedFor: 'u1', at: new Date() }, { caps: [] })
    ).toBe(false);

    expect(await store.getShow('claimed')).toMatchObject({
      ownerId: 'u2',
      claimToken: 'tok-successor',
      draft: trial.draft,
      plan: { state: 'trial' }
    });
    expect(await store.getDeployment('dep_u1')).toBeUndefined();
    // The new owner's own writes land.
    expect(await store.saveDraft('claimed', 'u2', { ...trial.draft, blurb: 'Ours now.' })).toBe(true);
    expect((await store.getShow('claimed'))?.draft.blurb).toBe('Ours now.');
  });

  test('a new link needs a trial', async () => {
    await store.saveShow({ ...trial, plan: { state: 'active', subscriptionId: 'sub_4' } });
    expect(await store.setClaimToken('claimed', 'u1', 'tok-late')).toBe(false);
    expect((await store.getShow('claimed'))?.claimToken).toBeNull();
  });

  test('a withdrawn or replaced link cannot be claimed', async () => {
    await store.saveShow(trial);
    await store.setClaimToken('claimed', 'u1', 'tok-withdrawn');
    await store.setClaimToken('claimed', 'u1', null);
    expect(await claim('tok-withdrawn', 'u2')).toBeUndefined();

    await store.setClaimToken('claimed', 'u1', 'tok-old');
    await store.setClaimToken('claimed', 'u1', 'tok-new');
    expect(await claim('tok-old', 'u2')).toBeUndefined();
    expect((await store.getShow('claimed'))).toMatchObject({ ownerId: 'u1', claimToken: 'tok-new' });
  });
});

test('a cache forgets entries past their age', async () => {
  const { forgetStale } = await import('../src/server/feed');
  const cache = new Map([
    ['old', { at: Date.now() - 10 * 60_000 }],
    ['new', { at: Date.now() }]
  ]);
  forgetStale(cache, 5 * 60_000);
  expect([...cache.keys()]).toEqual(['new']);
});

test('a show saved in a state this version can’t read holds up no other in the hourly pass', async () => {
  const site = { published: show.draft, projectId: 'prj' };
  await store.saveShow({ ...show, ...site, id: 'readable', slug: 'readable' });
  await store.saveShow({ ...show, ...site, id: 'from-later', slug: 'from-later' });
  const { db } = await import('../src/server/db');
  await db.run("update show set plan_state = 'from a later version' where id = 'from-later'");
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  for (const walked of [store.publishedShows, store.showsToReconcile]) {
    const ids = (await walked()).map((s) => s.id);
    expect(ids).toContain('readable');
    expect(ids).not.toContain('from-later');
  }
  expect(logged).toHaveBeenCalledWith(expect.stringContaining('from-later'), expect.anything());
  logged.mockRestore();
});

test('another feed’s title and artwork replace the show’s, with its address, but not the fingerprint its site was built from', async () => {
  await store.saveShow(show);
  const feed = { ...show.feed, url: 'https://new.example/feed.xml', title: 'Fixture, moved', artwork: 'https://new.example/art.png', fingerprint: 'guid-9:9' };
  expect(await store.moveFeed('s1', 'u2', feed)).toBe(false);
  expect((await store.getShow('s1'))?.feed).toEqual(show.feed);
  expect(await store.moveFeed('s1', 'u1', feed)).toBe(true);
  const moved = { ...show, feed: { ...feed, fingerprint: 'guid-1:1' }, draft: { ...show.draft, rssFeed: feed.url } };
  expect(await store.getShow('s1')).toEqual(moved);

  // A page that never heard of the move saves the old address with its next edit.
  expect(await store.saveDraft('s1', 'u1', { ...show.draft, blurb: 'Edited.' })).toBe(true);
  expect(await store.getShow('s1')).toEqual({ ...moved, draft: { ...moved.draft, blurb: 'Edited.' } });
  // changeDraft finds the draft by its exact text.
  expect(await store.changeDraft('s1', 'u1', (draft) => ({ ...draft, blurb: 'Again.' }))).toMatchObject({ rssFeed: feed.url });
});
