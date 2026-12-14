import type { Deployment, Target } from './model';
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
  const { id, target, publishes, offline } = deployment;
  const kept = offline === undefined ? {} : { offline };
  switch (status.state) {
    case 'building':
      return deployment;
    case 'ready':
      return { state: 'ready', id, target, url: status.url, ...(publishes && { publishes }), ...kept };
    case 'error':
      return { state: 'error', id, target, message: status.message, ...kept };
  }
}
