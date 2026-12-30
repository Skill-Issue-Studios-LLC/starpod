import type { Vercel } from '@vercel/sdk';
import { expect, test, vi } from 'vitest';

import { LOCK_MS } from '../src/server/db/store';
import { vercelHosting } from '../src/server/platform/vercel-hosting';

test('a new project’s placeholder is sent only while setup may still deploy', async () => {
  const createDeployment = vi.fn();
  const vercel = {
    projects: {
      getProject: vi.fn().mockResolvedValue({ id: 'prj_1' }),
      getProjectDomain: vi.fn().mockResolvedValue({}),
      addProjectDomain: vi.fn()
    },
    deployments: {
      getDeployments: vi.fn().mockResolvedValue({ deployments: [] }),
      createDeployment
    }
  } as unknown as Vercel;
  const hosting = vercelHosting(vercel, 'team_1', 'sites.example');

  await expect(hosting.ensureProject('show', async () => false)).rejects.toThrow('taken over');
  expect(createDeployment).not.toHaveBeenCalled();

  expect(await hosting.ensureProject('show', async () => true)).toBe('prj_1');
  expect(createDeployment).toHaveBeenCalledOnce();
});

test('the placeholder and offline page skip the project’s Astro build', async () => {
  const createDeployment = vi.fn().mockResolvedValue({ id: 'dpl_1' });
  const vercel = {
    projects: {
      getProject: vi.fn().mockResolvedValue({ id: 'prj_1' }),
      getProjectDomain: vi.fn().mockResolvedValue({}),
      addProjectDomain: vi.fn()
    },
    deployments: { getDeployments: vi.fn().mockResolvedValue({ deployments: [] }), createDeployment }
  } as unknown as Vercel;
  const hosting = vercelHosting(vercel, 'team_1', 'sites.example');
  await hosting.ensureProject('show', async () => true);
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
  const hosting = vercelHosting({ deployments: { createDeployment } } as unknown as Vercel, 'team_1', 'sites.example');
  await hosting.deploy('prj_1', [{ file: 'a', data: 'b' }], 'production');
  await hosting.takeOffline('prj_1', 'pending:page');
  // The plan is read between the lock's renewal and the call.
  for (const [, { timeoutMs }] of createDeployment.mock.calls) expect(timeoutMs).toBeLessThanOrEqual(LOCK_MS - 15_000);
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

test('a failed build is told in words for its owner, and in Vercel’s in the log', async () => {
  const getDeployment = vi.fn().mockResolvedValue({ readyState: 'ERROR', errorMessage: 'Command "pnpm build" exited with 1' });
  const log = vi.spyOn(console, 'error').mockImplementation(() => {});
  const hosting = vercelHosting({ deployments: { getDeployment } } as unknown as Vercel, 'team_1', 'sites.example');
  expect(await hosting.deploymentStatus('dpl_1')).toEqual({
    state: 'error',
    message: 'Your site could not be built. Try again, and write to hello@starpod.studio if it keeps failing.'
  });
  expect(log).toHaveBeenCalledWith(expect.stringContaining('dpl_1'), 'Command "pnpm build" exited with 1');
  log.mockRestore();
});
