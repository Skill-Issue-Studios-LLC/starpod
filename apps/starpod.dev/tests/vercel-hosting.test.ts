import type { Vercel } from '@vercel/sdk';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { LOCK_MS } from '../src/server/db/store';
import { vercelHosting } from '../src/server/platform/vercel-hosting';

const show = { slug: 'fixture', createdAt: new Date('2026-12-22T12:00:00.000Z') };

test('a new project’s placeholder is sent only while setup may still deploy', async () => {
  const createDeployment = vi.fn();
  const vercel = {
    projects: {
      getProject: vi.fn().mockResolvedValue({ id: 'prj_1', createdAt: show.createdAt.getTime() }),
      getProjectDomain: vi.fn().mockResolvedValue({}),
      addProjectDomain: vi.fn()
    },
    deployments: {
      getDeployments: vi.fn().mockResolvedValue({ deployments: [] }),
      createDeployment
    }
  } as unknown as Vercel;
  const hosting = vercelHosting(vercel, 'team_1', 'sites.example', 'token');

  await expect(hosting.ensureProject(show, async () => false)).rejects.toThrow('taken over');
  expect(createDeployment).not.toHaveBeenCalled();

  expect(await hosting.ensureProject(show, async () => true)).toBe('prj_1');
  expect(createDeployment).toHaveBeenCalledOnce();
});

test('a project that can’t be the show’s is never set up as its own', async () => {
  const getProject = vi.fn();
  const createProject = vi.fn().mockResolvedValue({ id: 'prj_new' });
  const addProjectDomain = vi.fn();
  const createDeployment = vi.fn();
  const vercel = {
    projects: {
      getProject,
      createProject,
      getProjectDomain: vi.fn().mockRejectedValue({ statusCode: 404 }),
      addProjectDomain
    },
    deployments: { getDeployments: vi.fn().mockResolvedValue({ deployments: [] }), createDeployment }
  } as unknown as Vercel;
  const hosting = vercelHosting(vercel, 'team_1', 'sites.example', 'token');
  const made = show.createdAt.getTime();

  for (const other of [
    { id: 'prj_old', name: 'starpod-fixture', createdAt: made - 60 * 60_000 },
    { id: 'prj_repo', name: 'starpod-fixture', createdAt: made + 1_000, link: { type: 'github' } }
  ]) {
    getProject.mockResolvedValue(other);
    await expect(hosting.ensureProject(show, async () => true)).rejects.toThrow('not the show');
  }
  expect(createDeployment).not.toHaveBeenCalled();
  expect(addProjectDomain).not.toHaveBeenCalled();

  // With none by that name, it gets its own.
  getProject.mockRejectedValue({ statusCode: 404 });
  expect(await hosting.ensureProject(show, async () => true)).toBe('prj_new');
  // It holds the show's submit lock, so an answer that never comes can't hold it for good.
  expect(createProject.mock.calls[0][1]).toEqual({ timeoutMs: 30_000 });
});

test('the placeholder and offline page skip the project’s Astro build', async () => {
  const createDeployment = vi.fn().mockResolvedValue({ id: 'dpl_1' });
  const vercel = {
    projects: {
      getProject: vi.fn().mockResolvedValue({ id: 'prj_1', createdAt: show.createdAt.getTime() }),
      getProjectDomain: vi.fn().mockResolvedValue({}),
      addProjectDomain: vi.fn()
    },
    deployments: { getDeployments: vi.fn().mockResolvedValue({ deployments: [] }), createDeployment }
  } as unknown as Vercel;
  const hosting = vercelHosting(vercel, 'team_1', 'sites.example', 'token');
  await hosting.ensureProject(show, async () => true);
  expect(await hosting.takeOffline('prj_1', 'pending:page')).toEqual({ id: 'dpl_1' });
  // So findDeployment finds it if its answer is lost.
  expect(createDeployment.mock.lastCall?.[0].requestBody.meta).toEqual({ studioRef: 'pending:page' });
  // A setting left out falls back to the preset, and `astro build` fails with nothing installed.
  const sent = { framework: null, installCommand: 'true', buildCommand: 'true', outputDirectory: 'public' };
  for (const [{ requestBody }] of createDeployment.mock.calls) {
    expect(requestBody).toMatchObject({ target: 'production', projectSettings: sent });
    expect(requestBody.files[0].file).toBe('public/index.html');
  }
  expect(createDeployment).toHaveBeenCalledTimes(2);
});

test('a build that is still going out gives up before another request can take the lock', async () => {
  const createDeployment = vi.fn().mockResolvedValue({ id: 'dpl_1', url: 'x.vercel.app' });
  const hosting = vercelHosting({ deployments: { createDeployment } } as unknown as Vercel, 'team_1', 'sites.example', 'token');
  await hosting.deploy('prj_1', [{ file: 'a', data: 'b' }], 'production');
  await hosting.takeOffline('prj_1', 'pending:page');
  // The plan is read between the lock's renewal and the call.
  for (const [, { timeoutMs }] of createDeployment.mock.calls) expect(timeoutMs).toBeLessThanOrEqual(LOCK_MS - 15_000);
  expect(createDeployment).toHaveBeenCalledTimes(2);
});

test('a site build resets what the static pages set, so the Astro build runs', async () => {
  const createDeployment = vi.fn().mockResolvedValue({ id: 'dpl_1', url: 'x.vercel.app' });
  const vercel = { deployments: { createDeployment } } as unknown as Vercel;
  await vercelHosting(vercel, 'team_1', 'sites.example', 'token').deploy('prj_1', [{ file: 'a', data: 'b' }], 'production');
  expect(createDeployment.mock.calls[0][0].requestBody.projectSettings).toEqual({
    framework: 'astro',
    installCommand: null,
    buildCommand: null,
    outputDirectory: null
  });
});

test('visit counting is turned on for the show’s project, and a refusal is an error', async () => {
  const fetched = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(Response.json({ value: true }));
  const hosting = vercelHosting({} as Vercel, 'team_1', 'sites.example', 'token');
  await hosting.countVisits('prj_1');
  const [url, init] = fetched.mock.calls[0];
  expect(url).toBe('https://api.vercel.com/web/insights/toggle?projectId=prj_1&teamId=team_1');
  expect(init).toMatchObject({ method: 'POST', body: '{"value":true}', headers: { authorization: 'Bearer token' } });
  fetched.mockResolvedValueOnce(new Response('', { status: 403 }));
  await expect(hosting.countVisits('prj_1')).rejects.toThrow('403');
  fetched.mockRestore();
});

describe('reading visits', () => {
  const span = { since: new Date('2026-12-29T00:00:00Z'), until: new Date('2026-12-31T09:00:00Z'), by: 'day' as const };
  const hosting = vercelHosting({} as Vercel, 'team_1', 'sites.example', 'token');
  const answering = (answer: (by: string, url: URL) => Response) =>
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = new URL(String(input));
      return answer(url.searchParams.get('by')!, url);
    });
  afterEach(() => vi.restoreAllMocks());

  test('fills in quiet days and leaves out the row for the rest', async () => {
    const urls: URL[] = [];
    answering((by, url) => {
      urls.push(url);
      const data = {
        day: [{ timestamp: '2026-12-30T00:00:00.000Z', visitors: 4, pageviews: 9 }],
        requestPath: [{ requestPath: 'Others', visitors: 8, pageviews: 8 }, { requestPath: '/a', visitors: 3, pageviews: 5 }],
        referrerHostname: [{ referrerHostname: '', visitors: 4, pageviews: 9 }],
        country: [{ country: 'US', visitors: 4, pageviews: 9 }]
      }[by];
      return Response.json({ data });
    });
    expect(await hosting.visits('prj_1', span)).toEqual({
      by: 'day',
      steps: [
        { start: '2026-12-29T00:00:00.000Z', visitors: 0, pageviews: 0 },
        { start: '2026-12-30T00:00:00.000Z', visitors: 4, pageviews: 9 },
        { start: '2026-12-31T00:00:00.000Z', visitors: 0, pageviews: 0 }
      ],
      paths: [{ name: '/a', visitors: 3 }],
      referrers: [{ name: '', visitors: 4 }],
      countries: [{ name: 'US', visitors: 4 }]
    });
    for (const url of urls) {
      expect(Object.fromEntries(url.searchParams)).toMatchObject({ projectId: 'prj_1', teamId: 'team_1', since: span.since.toISOString() });
    }
    // Vercel gives 10 rows unless asked for more: too few for a month of days.
    expect(urls.find((url) => url.searchParams.get('by') === 'day')?.searchParams.get('limit')).toBe('100');
  });

  test('a project that never counted has none, and any other refusal is an error', async () => {
    answering(() => Response.json({ error: { code: 'web_analytics_not_enabled' } }, { status: 400 }));
    expect(await hosting.visits('prj_1', span)).toBeNull();
    answering(() => Response.json({ error: { code: 'forbidden' } }, { status: 403 }));
    await expect(hosting.visits('prj_1', span)).rejects.toThrow('403 (forbidden)');
  });

  test.each([
    ['no data', {}],
    ['rows without counts', { data: [{ timestamp: '2026-12-30T00:00:00.000Z', requestPath: '/a' }] }],
    ['days without a date', { data: [{ visitors: 4, pageviews: 9 }] }]
  ])('an answer with %s is an error, not a project that never counted', async (_, answer) => {
    answering(() => Response.json(answer));
    await expect(hosting.visits('prj_1', span)).rejects.toThrow();
  });
});

test('a domain call gives up well inside the domain lock’s lease', async () => {
  const removeProjectDomain = vi.fn().mockResolvedValue({});
  const vercel = { projects: { removeProjectDomain } } as unknown as Vercel;
  await vercelHosting(vercel, 'team_1', 'sites.example', 'token').removeDomain('prj_1', 'show.com');
  expect(removeProjectDomain.mock.calls[0][1]).toEqual({ timeoutMs: 20_000 });
});

test('a lost build is looked for past the first page of deployments, back to when it was sent', async () => {
  const getDeployments = vi
    .fn()
    .mockResolvedValueOnce({ deployments: [{ uid: 'dpl_new', meta: {} }], pagination: { next: 5_000 } })
    .mockResolvedValueOnce({ deployments: [{ uid: 'dpl_lost', meta: { studioRef: 'pending:abc' } }], pagination: { next: 2_000 } });
  const vercel = { deployments: { getDeployments } } as unknown as Vercel;
  const hosting = vercelHosting(vercel, 'team_1', 'sites.example', 'token');
  expect(await hosting.findDeployment('prj_1', 'pending:abc', 1_000)).toEqual({ id: 'dpl_lost' });
  expect(getDeployments.mock.calls[1][0]).toMatchObject({ until: 5_000, since: 1_000 });
  // Nothing older than `since` is asked for.
  getDeployments.mockReset();
  getDeployments.mockResolvedValueOnce({ deployments: [], pagination: { next: 500 } });
  expect(await hosting.findDeployment('prj_1', 'pending:abc', 1_000)).toBeNull();
  expect(getDeployments).toHaveBeenCalledTimes(1);
});

test.each([
  ['READY', 'ready'],
  ['BUILDING', 'building'],
  ['QUEUED', 'building'],
  ['ERROR', 'failed'],
  ['CANCELED', 'failed']
])('a production target %s reads as %s', async (readyState, state) => {
  const getProject = vi.fn().mockResolvedValue({ targets: { production: { id: 'dpl_1', readyState } } });
  const vercel = { projects: { getProject } } as unknown as Vercel;
  expect(await vercelHosting(vercel, 'team_1', 'sites.example', 'token').productionDeployment('prj_1')).toEqual({
    id: 'dpl_1',
    state
  });
});

describe('deleting a show’s project', () => {
  const { createdAt } = show;
  const unrecorded = { ...show, projectId: null };
  const fence = async () => {};
  const notFound = Object.assign(new Error('Not found'), { statusCode: 404 });
  const host = (found: object | Error, builds: object[] = [{ uid: 'dpl_1', meta: { studioRef: 'pending:1' } }]) => {
    const deployments = { getDeployments: vi.fn().mockResolvedValue({ deployments: builds }) };
    const getProject = found instanceof Error ? vi.fn().mockRejectedValue(found) : vi.fn().mockResolvedValue(found);
    const deleteProject = vi.fn().mockResolvedValue(undefined);
    const getProjectDomain = vi.fn().mockResolvedValue({});
    const vercel = { projects: { getProject, deleteProject, getProjectDomain }, deployments } as unknown as Vercel;
    return { getProject, deleteProject, hosting: vercelHosting(vercel, 'team_1', 'sites.example', 'token') };
  };

  test('goes by its ID, or by its name when the ID was never recorded', async () => {
    const found = { id: 'prj_1', name: 'starpod-fixture', createdAt: createdAt.getTime() + 1_000 };
    const byName = host(found);
    await byName.hosting.deleteProject(unrecorded, fence);
    expect(byName.getProject.mock.calls[0][0]).toEqual({ idOrName: 'starpod-fixture', teamId: 'team_1' });
    expect(byName.deleteProject.mock.calls[0][0]).toEqual({ idOrName: 'prj_1', teamId: 'team_1' });
    const byId = host(found);
    await byId.hosting.deleteProject({ ...show, projectId: 'prj_1' }, fence);
    expect(byId.getProject.mock.calls[0][0]).toEqual({ idOrName: 'prj_1', teamId: 'team_1' });
    expect(byId.deleteProject).toHaveBeenCalledOnce();
  });

  test('one found by its name alone goes only if nothing or a build of Studio’s was deployed to it last', async () => {
    const found = { id: 'prj_1', name: 'starpod-fixture', createdAt: createdAt.getTime() + 1_000 };
    const theirs = [{ uid: 'dpl_theirs', name: 'starpod-fixture', meta: { githubCommitRef: 'main' } }];
    const { hosting, deleteProject } = host(found, theirs);
    await expect(hosting.deleteProject(unrecorded, fence)).rejects.toThrow('starpod-fixture');
    expect(deleteProject).not.toHaveBeenCalled();
    // Nor is it taken for the show's, which would record its ID.
    await expect(hosting.ensureProject(show, async () => true)).rejects.toThrow('starpod-fixture');
    // One whose ID was recorded is the show's.
    await hosting.deleteProject({ ...show, projectId: 'prj_1' }, fence);
    expect(deleteProject).toHaveBeenCalledOnce();
    const unused = host(found, []);
    await unused.hosting.deleteProject(unrecorded, fence);
    expect(unused.deleteProject).toHaveBeenCalledOnce();
  });

  test.each(['createDeployment', 'addProjectDomain'])('one whose setup stopped at %s goes by its name', async (step) => {
    let project: object | undefined;
    const deployments: object[] = [];
    const calls = {
      getProject: async () => project ?? Promise.reject(notFound),
      createProject: async () => (project = { id: 'prj_1', name: 'starpod-fixture', createdAt: createdAt.getTime() + 1_000 }),
      deleteProject: async () => (project = undefined),
      getProjectDomain: async () => Promise.reject(notFound),
      addProjectDomain: async () => {},
      getDeployments: async () => ({ deployments }),
      createDeployment: async ({ requestBody: { meta } }: { requestBody: { meta?: object } }) => deployments.unshift({ uid: 'dpl_1', meta }),
      [step]: () => Promise.reject(new Error('down'))
    };
    const hosting = vercelHosting({ projects: calls, deployments: calls } as unknown as Vercel, 'team_1', 'sites.example', 'token');
    await expect(hosting.ensureProject(show, async () => true)).rejects.toThrow('down');
    expect(project).toBeDefined();
    await hosting.deleteProject(unrecorded, fence);
    expect(project).toBeUndefined();
  });

  test('one already gone is fine, also between the look and the deletion', async () => {
    const gone = host(notFound);
    await gone.hosting.deleteProject(unrecorded, fence);
    expect(gone.deleteProject).not.toHaveBeenCalled();
    const going = host({ id: 'prj_1', name: 'starpod-fixture', createdAt: createdAt.getTime() });
    going.deleteProject.mockRejectedValue(notFound);
    await going.hosting.deleteProject(unrecorded, fence);
  });

  test.each([
    ['older than the show', { createdAt: createdAt.getTime() - 24 * 60 * 60_000 }, null],
    ['older than the show, its ID recorded all the same', { createdAt: createdAt.getTime() - 24 * 60 * 60_000 }, 'prj_1'],
    ['of unknown age', {}, null],
    ['linked to a repository', { createdAt: createdAt.getTime(), link: { type: 'github' } }, 'prj_1']
  ])('one %s is left alone', async (_what, project, projectId) => {
    const { hosting, deleteProject } = host({ id: 'prj_1', name: 'starpod-fixture', ...project });
    await expect(hosting.deleteProject({ ...show, projectId }, fence)).rejects.toThrow('starpod-fixture');
    expect(deleteProject).not.toHaveBeenCalled();
    // Nor does the show take it for its own in the first place.
    if (!projectId) await expect(hosting.ensureProject(show, async () => true)).rejects.toThrow('starpod-fixture');
  });
});

test('a failed build is told in words for its owner, and in Vercel’s in the log', async () => {
  const getDeployment = vi.fn().mockResolvedValue({ readyState: 'ERROR', errorMessage: 'Command "pnpm build" exited with 1' });
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const hosting = vercelHosting({ deployments: { getDeployment } } as unknown as Vercel, 'team_1', 'sites.example', 'token');
  expect(await hosting.deploymentStatus('dpl_1')).toEqual({
    state: 'error',
    message: 'Your site could not be built. Try again, and write to hello@starpod.studio if it keeps failing.'
  });
  expect(log).toHaveBeenCalledWith(expect.stringContaining('dpl_1'), 'Command "pnpm build" exited with 1');
  log.mockRestore();
});
