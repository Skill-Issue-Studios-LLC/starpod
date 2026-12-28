import { sameSettings } from '../lib/same-settings';
import type { Deployment, ShowSettings, Target } from './model';
import type { DeploymentStatus } from './platform/types';

export const startDeployment = (
  id: string,
  target: Target,
  now: Date
): Extract<Deployment, { state: 'building' }> => ({
  state: 'building',
  id,
  target,
  startedAt: now.toISOString()
});

/** Applies what the host reports. Only a building deployment moves; ready and error are final. */
export function nextDeployment(deployment: Deployment, status: DeploymentStatus): Deployment {
  if (deployment.state !== 'building') {
    return deployment;
  }
  const { id, target, publishes, offline, startedAt } = deployment;
  const kept = offline ? { offline } : {};
  switch (status.state) {
    case 'building':
      return deployment;
    case 'ready':
      return { state: 'ready', id, target, url: status.url, ...(publishes && { publishes }), ...kept };
    case 'error': {
      if (!publishes) return { state: 'error', id, target, message: status.message, ...kept };
      const { seq, siteUrl, fingerprint, code, failedBefore } = publishes;
      const failed = { seq, siteUrl, fingerprint, ...(code && { code }), startedAt, count: (failedBefore?.count ?? 0) + 1 };
      return { state: 'error', id, target, message: status.message, ...kept, failed };
    }
  }
}

type Ready = Extract<Deployment, { state: 'ready' }>;

/**
 * The build that shows the draft best, of `deployments`, newest first: the
 * newest, unless it only rebuilt published settings the draft has moved on
 * from and the owner has made a preview since publishing them.
 */
export function previewOf(deployments: readonly Deployment[], draft: ShowSettings): Ready | undefined {
  const ready = deployments.filter((d): d is Ready => d.state === 'ready');
  const own = ready.find(({ publishes: p }) => !p || p.seq === p.build || sameSettings(p.settings, draft));
  return own?.target === 'preview' ? own : ready[0];
}
