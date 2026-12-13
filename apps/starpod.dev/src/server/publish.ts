// The one way a show's site gets built: Publish, the preview button, a
// domain going live and the feed cron all call deploy().
import { domainsOf, getDeployment, getShow, saveDeployment, updateShow } from './db/store';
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
 * Builds the show's draft. Production also marks the draft published, and
 * needs a plan that may go live.
 */
export async function deploy(
  show: Show,
  target: Target,
  settings: ShowSettings = show.draft
): Promise<Deployment> {
  const refuse = () => new CannotGoLive('Subscribe to Standard to publish your site.');
  if (target === 'production' && !canGoLive(show.plan)) throw refuse();
  const projectId = show.projectId ?? (await platform.hosting.ensureProject(show.slug));
  const episodes = await fetchEpisodes(settings.rssFeed);
  const files = siteFiles({ url: await siteUrl(show), dashboard: DASHBOARD_ORIGIN }, settings, episodes);
  // The plan again, just before the build goes out: a cancellation may have
  // landed while the feed was fetched.
  if (target === 'production') {
    const current = await getShow(show.id);
    if (!current || !canGoLive(current.plan)) throw refuse();
  }
  const { id } = await platform.hosting.deploy(projectId, files, target);
  const deployment = startDeployment(id, target, new Date());
  await saveDeployment(show.id, deployment);
  await updateShow(show.id, { projectId, ...(target === 'production' && { published: settings }) });
  return deployment;
}

/** Asks the host how a building deployment is doing and stores the answer. */
export async function refreshDeployment(id: string): Promise<Deployment | undefined> {
  const stored = await getDeployment(id);
  if (!stored) return undefined;
  const { showId, ...deployment } = stored;
  if (deployment.state !== 'building') return deployment;
  const next = nextDeployment(deployment, await platform.hosting.deploymentStatus(id));
  if (next !== deployment) await saveDeployment(showId, next);
  return next;
}

/** Rebuilds a live show when its feed has a new episode. */
export async function redeployIfFeedChanged(showId: string, fingerprint: string) {
  const show = await getShow(showId);
  if (!show?.published || show.feed.fingerprint === fingerprint || !canGoLive(show.plan)) {
    return null;
  }
  // Rebuild what is published, not the unpublished draft. The fingerprint is
  // saved only once the build is submitted, so a failed one is retried.
  const deployment = await deploy(show, 'production', show.published);
  await updateShow(show.id, { feed: { ...show.feed, fingerprint } });
  return deployment;
}
