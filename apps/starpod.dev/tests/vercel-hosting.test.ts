import type { Vercel } from '@vercel/sdk';
import { expect, test, vi } from 'vitest';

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
