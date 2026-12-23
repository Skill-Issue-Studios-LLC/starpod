import type { Vercel } from '@vercel/sdk';
import { describe, expect, test, vi } from 'vitest';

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
  const hosting = vercelHosting(vercel, 'team_1', 'sites.example');

  await expect(hosting.ensureProject(show, async () => false)).rejects.toThrow('taken over');
  expect(createDeployment).not.toHaveBeenCalled();

  expect(await hosting.ensureProject(show, async () => true)).toBe('prj_1');
  expect(createDeployment).toHaveBeenCalledOnce();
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
  const hosting = vercelHosting(vercel, 'team_1', 'sites.example');
  await hosting.ensureProject(show, async () => true);
  expect(await hosting.takeOffline('prj_1')).toEqual({ id: 'dpl_1' });
  // A setting left out falls back to the preset, and `astro build` fails with nothing installed.
  const sent = { framework: null, installCommand: 'true', buildCommand: 'true', outputDirectory: 'public' };
  for (const [{ requestBody }] of createDeployment.mock.calls) {
    expect(requestBody).toMatchObject({ target: 'production', projectSettings: sent });
    expect(requestBody.files[0].file).toBe('public/index.html');
  }
  expect(createDeployment).toHaveBeenCalledTimes(2);
});

test('a site build resets what the static pages set, so the Astro build runs', async () => {
  const createDeployment = vi.fn().mockResolvedValue({ id: 'dpl_1', url: 'x.vercel.app' });
  const vercel = { deployments: { createDeployment } } as unknown as Vercel;
  await vercelHosting(vercel, 'team_1', 'sites.example').deploy('prj_1', [{ file: 'a', data: 'b' }], 'production');
  expect(createDeployment.mock.calls[0][0].requestBody.projectSettings).toEqual({
    framework: 'astro',
    installCommand: null,
    buildCommand: null,
    outputDirectory: null
  });
});

test('a domain call gives up well inside the domain lock’s lease', async () => {
  const removeProjectDomain = vi.fn().mockResolvedValue({});
  const vercel = { projects: { removeProjectDomain } } as unknown as Vercel;
  await vercelHosting(vercel, 'team_1', 'sites.example').removeDomain('prj_1', 'show.com');
  expect(removeProjectDomain.mock.calls[0][1]).toEqual({ timeoutMs: 20_000 });
});

test('a lost build is looked for past the first page of deployments, back to when it was sent', async () => {
  const getDeployments = vi
    .fn()
    .mockResolvedValueOnce({ deployments: [{ uid: 'dpl_new', meta: {} }], pagination: { next: 5_000 } })
    .mockResolvedValueOnce({ deployments: [{ uid: 'dpl_lost', meta: { studioRef: 'pending:abc' } }], pagination: { next: 2_000 } });
  const vercel = { deployments: { getDeployments } } as unknown as Vercel;
  const hosting = vercelHosting(vercel, 'team_1', 'sites.example');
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
  expect(await vercelHosting(vercel, 'team_1', 'sites.example').productionDeployment('prj_1')).toEqual({
    id: 'dpl_1',
    state
  });
});

test.each([
  ['pending', 0, 'building'],
  ['in-progress', 60_000, 'building'],
  ['succeeded', 0, 'ready'],
  ['failed', 0, 'ready'],
  ['skipped', 0, 'ready'],
  // Vercel has given up on it, and may never say so.
  ['in-progress', 60 * 60_000, 'ready']
])('production is %s to move, asked %i ms ago: it reads as %s', async (jobStatus, ago, state) => {
  const getProject = vi.fn().mockImplementation(async ({ rollbackInfo }) => ({
    targets: { production: { id: 'dpl_1', readyState: 'READY' } },
    // Null unless it is asked for.
    lastAliasRequest: rollbackInfo ? { jobStatus, requestedAt: Date.now() - ago, toDeploymentId: 'dpl_0' } : null
  }));
  const vercel = { projects: { getProject } } as unknown as Vercel;
  expect(await vercelHosting(vercel, 'team_1', 'sites.example').productionDeployment('prj_1')).toEqual({ id: 'dpl_1', state });
});

test('every page of a project’s builds is listed, the ones already deleted left out', async () => {
  const getDeployments = vi
    .fn()
    .mockResolvedValueOnce({
      deployments: [
        { uid: 'dpl_4', target: null, readyState: 'BUILDING', createdAt: 4_000, meta: { studioRef: 'pending:abc' } },
        { uid: 'dpl_3', target: 'production', readyState: 'READY', createdAt: 3_000, ready: 3_500 }
      ],
      pagination: { next: 2_500 }
    })
    .mockResolvedValueOnce({
      deployments: [
        { uid: 'dpl_2', target: 'production', readyState: 'DELETED', createdAt: 2_000 },
        { uid: 'dpl_1', target: null, readyState: 'CANCELED', createdAt: 1_000 }
      ],
      pagination: { next: null }
    });
  const vercel = { deployments: { getDeployments } } as unknown as Vercel;
  expect(await vercelHosting(vercel, 'team_1', 'sites.example').listDeployments('prj_1')).toEqual([
    { id: 'dpl_4', target: 'preview', state: 'building', createdAt: 4_000, ref: 'pending:abc' },
    { id: 'dpl_3', target: 'production', state: 'ready', createdAt: 3_000, readyAt: 3_500 },
    { id: 'dpl_1', target: 'preview', state: 'failed', createdAt: 1_000 }
  ]);
  expect(getDeployments.mock.calls[1][0]).toMatchObject({ projectId: 'prj_1', until: 2_500 });
});

test('deleting a build already gone is fine, and any other refusal is not', async () => {
  const deleteDeployment = vi
    .fn()
    .mockRejectedValueOnce(Object.assign(new Error('Not found'), { statusCode: 404 }))
    .mockRejectedValueOnce(Object.assign(new Error('Forbidden'), { statusCode: 403 }));
  const hosting = vercelHosting({ deployments: { deleteDeployment } } as unknown as Vercel, 'team_1', 'sites.example');
  await hosting.deleteDeployment('dpl_1');
  expect(deleteDeployment.mock.calls[0][0]).toEqual({ id: 'dpl_1', teamId: 'team_1' });
  await expect(hosting.deleteDeployment('dpl_1')).rejects.toThrow('Forbidden');
});

describe('deleting a show’s project', () => {
  const { createdAt } = show;
  const unrecorded = { ...show, projectId: null };
  const fence = async () => {};
  const notFound = Object.assign(new Error('Not found'), { statusCode: 404 });
  const host = (found: object | Error) => {
    const deployments = { getDeployments: vi.fn().mockResolvedValue({ deployments: [{ uid: 'dpl_theirs' }] }) };
    const getProject = found instanceof Error ? vi.fn().mockRejectedValue(found) : vi.fn().mockResolvedValue(found);
    const deleteProject = vi.fn().mockResolvedValue(undefined);
    const getProjectDomain = vi.fn().mockResolvedValue({});
    const vercel = { projects: { getProject, deleteProject, getProjectDomain }, deployments } as unknown as Vercel;
    return { getProject, deleteProject, hosting: vercelHosting(vercel, 'team_1', 'sites.example') };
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
