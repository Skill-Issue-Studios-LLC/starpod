// The one way a show's site gets built: Publish, the preview button, a
// domain going live and the feed cron all call deploy().
import {
  buildingDeploymentIds,
  deploymentsOf,
  domainsOf,
  getDeployment,
  getShow,
  nextBuildSeq,
  publishIfNewer,
  saveDeployment,
  updateShow
} from './db/store';
import { nextDeployment, startDeployment } from './deployment';
import { readEpisodes } from './feed';
import type { Deployment, Publication, Show, ShowSettings, Target } from './model';
import { canGoLive } from './plan';
import { DASHBOARD_ORIGIN, platform, SITES_DOMAIN } from './platform';
import { siteFiles } from './site/files';

/** Where the show is served: its live domain, else its starpod subdomain. */
export async function siteUrl(show: Show): Promise<string> {
  const live = (await domainsOf(show.id)).find((d) => d.domain.state === 'live');
  return `https://${live?.name ?? `${show.slug}.${SITES_DOMAIN}`}`;
}

/** The show's hosting project, made and saved the first time it's needed. */
export async function projectOf(show: Show): Promise<string> {
  if (show.projectId) return show.projectId;
  const projectId = await platform.hosting.ensureProject(show.slug);
  await updateShow(show.id, { projectId });
  return projectId;
}

export class CannotGoLive extends Error {}

/** A rebuild of the published settings that a newer publish overtook. */
export class Superseded extends Error {}

/**
 * Builds the show. A preview builds the given settings, the draft by
 * default. A production build either publishes new settings, or, given
 * `rebuilds` (the publication they came from, null for none recorded),
 * rebuilds the published ones for a new episode or address. Production
 * needs a plan that may go live, and publishes once the build is ready:
 * see refreshDeployment.
 */
export async function deploy(
  show: Show,
  target: Target,
  settings: ShowSettings = show.draft,
  rebuilds?: Publication | null
): Promise<Deployment> {
  const refuse = () => new CannotGoLive('Subscribe to Standard to publish your site.');
  if (target === 'production' && !canGoLive(show.plan)) throw refuse();
  const projectId = await projectOf(show);
  const { episodes, fingerprint } = await readEpisodes(settings.rssFeed);
  const url = await siteUrl(show);
  // A preview counts no visitors: the owner may not have seen the switch yet.
  const built = target === 'preview' ? { ...settings, analytics: false } : settings;
  const files = siteFiles({ url, dashboard: DASHBOARD_ORIGIN }, built, episodes);
  let seq = 0;
  let build = 0;
  if (target === 'production') {
    // Again just before the build goes out: a cancellation, or a newer
    // publish, may have landed while the feed was read.
    const current = await getShow(show.id);
    if (!current || !canGoLive(current.plan)) throw refuse();
    build = await nextBuildSeq(show.id);
    if (rebuilds === undefined) {
      seq = build;
    } else {
      const newer = (await deploymentsOf(show.id)).some(
        (d) => d.state === 'building' && (d.publishes?.seq ?? 0) > (rebuilds?.seq ?? 0)
      );
      if (newer || current.publication?.seq !== rebuilds?.seq) throw new Superseded();
      seq = rebuilds?.seq ?? 0;
    }
  }
  const { id } = await platform.hosting.deploy(projectId, files, target);
  const deployment: Deployment = {
    ...startDeployment(id, target, new Date()),
    ...(target === 'production' && { publishes: { seq, build, settings, siteUrl: url, fingerprint } })
  };
  await saveDeployment(show.id, deployment);
  return deployment;
}

/**
 * Rebuilds what is published, never the unpublished draft. Null when
 * nothing is published, or a newer publish is on its way or live.
 */
export async function rebuildPublished(show: Show): Promise<Deployment | null> {
  if (!show.published) return null;
  try {
    return await deploy(show, 'production', show.published, show.publication);
  } catch (error) {
    if (error instanceof Superseded) return null;
    throw error;
  }
}

/**
 * Asks the host how a building deployment is doing and stores the answer.
 * A production build that turns ready publishes its settings, unless
 * newer settings are published already.
 */
export async function refreshDeployment(id: string): Promise<Deployment | undefined> {
  const stored = await getDeployment(id);
  if (!stored) return undefined;
  const { showId, ...deployment } = stored;
  if (deployment.state !== 'building') return deployment;
  const next = nextDeployment(deployment, await platform.hosting.deploymentStatus(id));
  if (next === deployment) return next;
  if (next.state === 'ready' && deployment.publishes) {
    await publishIfNewer(showId, deployment.publishes);
  }
  await saveDeployment(showId, next);
  return next;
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
 * new episode, or its address changed since its published build (a domain
 * went live or was removed, and that rebuild failed). The fingerprint and
 * address are saved only once the build is ready, so a failed build is
 * tried again on the next pass.
 */
export async function redeployIfStale(showId: string, fingerprint: string) {
  const show = await getShow(showId);
  if (!show?.published || !canGoLive(show.plan)) return null;
  // One rebuild at a time: the next pass looks again once it settles.
  const building = (await deploymentsOf(showId)).some(
    (d) => d.target === 'production' && d.state === 'building'
  );
  if (building) return null;
  const moved = show.publication?.siteUrl !== (await siteUrl(show));
  if (show.feed.fingerprint === fingerprint && !moved) return null;
  return rebuildPublished(show);
}
