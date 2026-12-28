import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { beforeAll, beforeEach, expect, test, vi } from 'vitest';

import { hue, type Show } from '../src/server/model';
import { CodeUnavailable } from '../src/server/platform/types';

// A show's own code on the fake platform and a scratch database: who may set
// it, and what a new commit or a silent GitHub does to its site.
const migrations = resolve('drizzle');
let store: typeof import('../src/server/db/store');
let publish: typeof import('../src/server/publish');
let platform: typeof import('../src/server/platform').platform;
let route: typeof import('../src/pages/api/shows/[id]/code');

const settings = {
  blurb: 'b',
  description: 'd',
  people: [{ id: 'ada', name: 'Ada', bio: '', photo: null, hosting: {}, exceptions: {} }],
  sponsors: [],
  platforms: {},
  rssFeed: 'https://example.com/feed.xml',
  theme: { accent: hue(292), mode: 'system' as const },
  analytics: true
};
const FINGERPRINT = 'ep-1:1';
const code = { repo: 'ada/site', branch: 'main' };
const [ONE, TWO] = ['1'.repeat(40), '2'.repeat(40)];

const showFor = (id: string, more: Partial<Show> = {}): Show => ({
  id,
  ownerId: 'staff',
  slug: id,
  feed: { url: settings.rssFeed, title: 'Fixture', description: '', people: [], fingerprint: 'g:1' },
  draft: settings,
  published: null,
  publication: null,
  projectId: null,
  claimToken: null,
  code,
  plan: { state: 'active', subscriptionId: 'sub_1' },
  ...more
});

vi.stubGlobal('fetch', async () =>
  new Response('<rss><channel><title>Fixture</title><item><guid>ep-1</guid><title>One</title></item></channel></rss>')
);

beforeAll(async () => {
  for (const key of ['VERCEL_TOKEN', 'POLAR_ACCESS_TOKEN', 'RESEND_API_KEY', 'BLOB_READ_WRITE_TOKEN']) delete process.env[key];
  process.env.STAFF_EMAILS = 'staff@starpod.dev';
  process.chdir(mkdtempSync(join(tmpdir(), 'starpod-show-code-')));
  process.env.TURSO_DATABASE_URL = 'file:test.db';
  const { db } = await import('../src/server/db');
  await (await import('drizzle-orm/libsql/migrator')).migrate(db, { migrationsFolder: migrations });
  const { user } = await import('../src/server/db/schema');
  await db.insert(user).values([
    { id: 'staff', name: 'Staff', email: 'staff@starpod.dev' },
    { id: 'host', name: 'Host', email: 'host@example.com' }
  ]);
  store = await import('../src/server/db/store');
  publish = await import('../src/server/publish');
  ({ platform } = await import('../src/server/platform'));
  route = await import('../src/pages/api/shows/[id]/code');
});

const headOf = () => vi.spyOn(platform.code, 'headOf');
beforeEach(() => void vi.restoreAllMocks());

/** Publishes the show at commit ONE and settles the build. */
async function published(id: string) {
  const show = showFor(id);
  await store.saveShow(show);
  const head = headOf().mockResolvedValue(ONE);
  const status = vi.spyOn(platform.hosting, 'deploymentStatus').mockResolvedValue({ state: 'ready', url: 'https://x.example' });
  vi.spyOn(platform.hosting, 'productionDeployment').mockResolvedValue(null);
  const sent = vi.spyOn(platform.hosting, 'deploy');
  await publish.refreshDeployment((await publish.deploy(show)).id);
  return { head, status, sent };
}

/** The commit a build was sent with, if any. */
const commitIn = (files: { file: string; data: string | Uint8Array }[]) => {
  const commit = files.find(({ file }) => file === 'site-code/commit.json');
  return commit && JSON.parse(String(commit.data));
};

const as = (user: 'staff' | 'host') => ({
  signedIn: { user: { id: user, email: user === 'staff' ? 'staff@starpod.dev' : 'host@example.com' } }
});
const put = (id: string, user: 'staff' | 'host', body: unknown) =>
  route.PUT({
    params: { id },
    locals: as(user),
    request: new Request('https://starpod.dev/api', { method: 'PUT', body: JSON.stringify(body) })
  } as never) as Promise<Response>;

test('only staff set or clear the code, on a claimed show too', async () => {
  await store.saveShow(showFor('mine', { ownerId: 'host', code: null }));
  await store.saveShow(showFor('ours', { code: null }));

  expect((await put('mine', 'host', code)).status).toBe(403);
  expect((await store.getShow('mine'))!.code).toBeNull();
  expect((await put('missing', 'staff', code)).status).toBe(404);
  expect((await put('mine', 'staff', code)).status).toBe(200);
  expect(await store.getShow('mine')).toMatchObject({ ownerId: 'host', code });

  const saved = await put('ours', 'staff', { repo: ' ada/site ', branch: 'main' });
  expect(await saved.json()).toEqual({ code, sha: expect.stringMatching(/^[0-9a-f]{40}$/) });
  expect((await store.getShow('ours'))!.code).toEqual(code);

  const remove = (id: string, user: 'staff' | 'host') =>
    route.DELETE({ params: { id }, locals: as(user) } as never) as Promise<Response>;
  await store.saveShow(showFor('handed-over', { ownerId: 'host' }));
  expect((await remove('handed-over', 'host')).status).toBe(403);
  expect((await store.getShow('handed-over'))!.code).toEqual(code);
  expect((await remove('handed-over', 'staff')).status).toBe(204);
  expect(await store.getShow('handed-over')).toMatchObject({ ownerId: 'host', code: null });
  expect((await remove('ours', 'staff')).status).toBe(204);
  expect((await store.getShow('ours'))!.code).toBeNull();
});

test('a repo or branch that is not one is refused, and nothing is saved', async () => {
  await store.saveShow(showFor('typo', { code: null }));
  for (const bad of [
    { repo: 'site', branch: 'main' },
    { repo: 'ada/..', branch: 'main' },
    { repo: 'https://github.com/ada/site', branch: 'main' },
    { repo: 'ada/site', branch: '../../x' },
    { repo: 'ada/site', branch: '' }
  ]) {
    expect((await put('typo', 'staff', bad)).status).toBe(400);
  }
  const missing = await put('typo', 'staff', { repo: 'ada/missing', branch: 'main' });
  expect(missing.status).toBe(422);
  expect((await missing.json()).error).toContain('no public repo ada/missing');
  expect((await store.getShow('typo'))!.code).toBeNull();
});

test('the draft an owner saves can’t carry code', async () => {
  const { ShowSettingsSchema } = await import('../src/server/model');
  const v = await import('valibot');
  expect(v.parse(ShowSettingsSchema, { ...settings, code })).toEqual(settings);
});

test('a new commit rebuilds the published site, once', async () => {
  const { head, sent } = await published('committed');
  expect((await store.getShow('committed'))!.publication).toMatchObject({ code: `ada/site@${ONE}` });
  expect(commitIn(sent.mock.lastCall![1])).toEqual({ repo: 'ada/site', sha: ONE });
  expect(await publish.redeployIfStale('committed', FINGERPRINT)).toBeNull();

  head.mockResolvedValue(TWO);
  const rebuilt = (await publish.redeployIfStale('committed', FINGERPRINT))!;
  expect(rebuilt).toMatchObject({ target: 'production', publishes: { code: `ada/site@${TWO}` } });
  expect(commitIn(sent.mock.lastCall![1])).toEqual({ repo: 'ada/site', sha: TWO });
  await publish.refreshDeployment(rebuilt.id);
  expect(await publish.redeployIfStale('committed', FINGERPRINT)).toBeNull();
});

test('a commit whose build fails waits like any other, and a newer commit goes at once', async () => {
  const { head, status } = await published('broken');
  const pass = async () => {
    const deployment = await publish.redeployIfStale('broken', FINGERPRINT);
    if (deployment) await publish.refreshDeployment(deployment.id);
    return Boolean(deployment);
  };
  status.mockResolvedValue({ state: 'error', message: 'exit code 1' });
  head.mockResolvedValue(TWO);
  expect([await pass(), await pass(), await pass()]).toEqual([true, true, false]);
  head.mockResolvedValue('3'.repeat(40));
  expect(await pass()).toBe(true);
});

test('clearing the code rebuilds the site without it', async () => {
  const { sent } = await published('cleared');
  await store.setCode('cleared', 'staff', null);
  expect(await publish.redeployIfStale('cleared', FINGERPRINT)).toMatchObject({ target: 'production' });
  expect(commitIn(sent.mock.lastCall![1])).toBeUndefined();
});

test('while GitHub can’t say what the commit is, the site stays as it is and Publish says why', async () => {
  const { head, sent } = await published('silent');
  sent.mockClear();
  head.mockRejectedValue(new CodeUnavailable('Could not read ada/site from GitHub: it answered 500.'));
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

  // Even with a new episode out: it waits rather than going out without the code.
  expect(await publish.redeployIfStale('silent', 'ep-2:2')).toBeNull();
  expect(logged).toHaveBeenCalledWith(expect.stringContaining('left silent as it is'));

  const { build } = await import('../src/server/http');
  const show = (await store.getShow('silent'))!;
  const refused = await build(() => publish.deploy(show));
  expect(refused.status).toBe(502);
  expect((await refused.json()).error).toContain('it answered 500');
  expect(sent).not.toHaveBeenCalled();
  expect((await store.getShow('silent'))!.publication).toMatchObject({ code: `ada/site@${ONE}` });

  head.mockResolvedValue(ONE);
  expect(await publish.redeployIfStale('silent', 'ep-2:2')).not.toBeNull();
});
