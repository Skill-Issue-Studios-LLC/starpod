import type { Deployment, Target } from './model';
import type { DeploymentStatus } from './platform/types';

const PENDING = 'pending:';
/** A build recorded before it was submitted, whose host ID never came back. */
export const unrecorded = (id: string) => id.startsWith(PENDING);
export const pendingId = (token: string) => `${PENDING}${token}`;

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
      const { seq, siteUrl, fingerprint, failedBefore } = publishes;
      const failed = {
        seq,
        siteUrl,
        fingerprint,
        startedAt,
        count: (failedBefore?.count ?? 0) + 1,
        told: failedBefore?.told ?? false
      };
      return { state: 'error', id, target, message: status.message, ...kept, failed };
    }
  }
}
