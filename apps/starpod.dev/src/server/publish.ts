// The one way a show's site gets built: Publish, the preview button, a
// domain going live and the feed cron all call deploy().
import { buildingDeploymentIds, deploymentsOf, domainsOf, getDeployment, getShow, saveDeployment, updateShow } from './db/store';
import { nextDeployment, startDeployment } from './deployment';
import type { Deployment, Show, ShowSettings, Target } from './model';
import { fetchEpisodes } from './feed';
import { canGoLive } from './plan';
import { DASHBOARD_ORIGIN, platform, SITES_DOMAIN } from './platform';
import { siteFiles } from './site/files';

/** Where the show is served: its live domain, else its starpod subdomain. */
export async function siteUrl(show: Show): Promise<string> {
  const live = (await domainsOf(show.id)).find((d) => d.domain.state === 'live');
  return `https://${live?.name ?? `${show.slug}.${SITES_DOMAIN}`}`;
}

export class CannotGoLive extends Error {}

/**
 * Builds the show's draft. Production needs a plan that may go live, and
 * marks the settings published (and the feed's fingerprint seen) once the
 * build is ready: see refreshDeployment.
 */
export async function deploy(
  show: Show,
  target: Target,
  settings: ShowSettings = show.draft,
  fingerprint?: string
): Promise<Deployment> {
  const refuse = () => new CannotGoLive('Subscribe to Standard to publish your site.');
  if (target === 'production' && !canGoLive(show.plan)) throw refuse();
  const projectId = show.projectId ?? (await platform.hosting.ensureProject(show.slug));
  const episodes = await fetchEpisodes(settings.rssFeed);
  const url = await siteUrl(show);
  // A preview counts no visitors: the owner may not have seen the switch yet.
  const built = target === 'preview' ? { ...settings, analytics: false } : settings;
  const files = siteFiles({ url, dashboard: DASHBOARD_ORIGIN }, built, episodes);
  // The plan again, just before the build goes out: a cancellation may have
  // landed while the feed was fetched.
  if (target === 'production') {
    const current = await getShow(show.id);
    if (!current || !canGoLive(current.plan)) throw refuse();
  }
  const { id } = await platform.hosting.deploy(projectId, files, target);
  const deployment: Deployment = {
    ...startDeployment(id, target, new Date()),
    ...(target === 'production' && { publishes: { settings, siteUrl: url, fingerprint } })
  };
  await saveDeployment(show.id, deployment);
  await updateShow(show.id, { projectId });
  return deployment;
}

/**
 * Asks the host how a building deployment is doing and stores the answer.
 * A production build that turns ready publishes its settings, unless a
 * newer production build is already live.
 */
export async function refreshDeployment(id: string): Promise<Deployment | undefined> {
  const stored = await getDeployment(id);
  if (!stored) return undefined;
  const { showId, ...deployment } = stored;
  if (deployment.state !== 'building') return deployment;
  const next = nextDeployment(deployment, await platform.hosting.deploymentStatus(id));
  if (next === deployment) return next;
  if (next.state === 'ready' && deployment.publishes) {
    await publishReady(showId, deployment);
  }
  await saveDeployment(showId, next);
  return next;
}

async function publishReady(
  showId: string,
  { id, publishes }: Extract<Deployment, { state: 'building' }>
) {
  const [show, deployments] = await Promise.all([getShow(showId), deploymentsOf(showId)]);
  if (!show || !publishes) return;
  // Newest first: those ahead of this one started after it.
  const at = deployments.findIndex((d) => d.id === id);
  const newer = at < 0 ? deployments : deployments.slice(0, at);
  if (newer.some((d) => d.target === 'production' && d.state === 'ready')) return;
  const { settings, fingerprint } = publishes;
  await updateShow(showId, {
    published: settings,
    ...(fingerprint && { feed: { ...show.feed, fingerprint } })
  });
}

/**
 * Settles every build still marked building, for builds nobody's tab
 * watched to the end: the feed cron runs it before checking feeds.
 */
export async function refreshBuildingDeployments(): Promise<void> {
  const results = await Promise.allSettled((await buildingDeploymentIds()).map(refreshDeployment));
  for (const result of results) {
    if (result.status === 'rejected') console.error('Deployment refresh failed', result.reason);
  }
}

/**
 * Rebuilds a live show whose site is out of date: its published feed has a
 * new episode, or its address changed since the last ready build (a domain
 * went live or was removed, and that rebuild failed). What is seen is saved
 * only once the build is ready, so a failed build is tried again on the
 * next pass.
 */
export async function redeployIfStale(showId: string, fingerprint: string) {
  const show = await getShow(showId);
  if (!show?.published || !canGoLive(show.plan)) return null;
  const production = (await deploymentsOf(showId)).filter((d) => d.target === 'production');
  if (production.some((d) => d.state === 'building')) return null;
  const lastReady = production.find((d) => d.state === 'ready');
  const moved = lastReady?.publishes?.siteUrl !== (await siteUrl(show));
  if (show.feed.fingerprint === fingerprint && !moved) return null;
  // Rebuild what is published, not the unpublished draft.
  return deploy(show, 'production', show.published, fingerprint);
}
