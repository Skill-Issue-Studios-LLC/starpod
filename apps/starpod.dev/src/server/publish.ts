// The one way a show's site gets built: Publish, the preview button, a
// domain going live and the feed cron all call deploy().
import { domainsOf, getDeployment, getShow, saveDeployment, saveShow } from './db/store';
import { nextDeployment, startDeployment } from './deployment';
import type { Deployment, Show, ShowSettings, Target } from './model';
import { currentHosts } from './cast';
import { fetchEpisodes } from './feed';
import { canGoLive } from './plan';
import { DASHBOARD_ORIGIN, platform, SITES_DOMAIN } from './platform';
import { siteFiles } from './site/files';

/** Where the show is served: its live domain, else its starpod subdomain. */
export async function siteUrl(show: Show): Promise<string> {
  const live = (await domainsOf(show.id)).find((d) => d.domain.state === 'live');
  return `https://${live?.name ?? `${show.slug}.${SITES_DOMAIN}`}`;
}

const fileName = (name: string, type: string) =>
  `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'host'}.${
    type.includes('png') ? 'png' : 'jpg'
  }`;

/**
 * Photos are stored as URLs. The site's hosts need theirs as files, so each
 * current host's is fetched and their `photo` becomes its file name; one
 * with no photo gets a file name Starpod renders as initials. Everyone
 * else's photo, and sponsor logos, stay URLs the site loads as they are.
 */
async function withPhotoFiles(settings: ShowSettings) {
  const photos: Record<string, Uint8Array> = {};
  const hosts = new Set(currentHosts(settings.people).map((person) => person.id));
  const people = await Promise.all(
    settings.people.map(async (person) => {
      if (!hosts.has(person.id)) return person;
      if (!person.photo || !/^(https?:|data:)/.test(person.photo)) {
        return { ...person, photo: person.photo || fileName(person.name, 'jpg') };
      }
      const response = await fetch(person.photo);
      const name = fileName(person.name, response.headers.get('content-type') ?? '');
      photos[name] = new Uint8Array(await response.arrayBuffer());
      return { ...person, photo: name };
    })
  );
  return { settings: { ...settings, people }, photos };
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
  if (target === 'production' && !canGoLive(show.plan)) {
    throw new CannotGoLive('Subscribe to Standard to publish your site.');
  }
  const projectId = show.projectId ?? (await platform.hosting.ensureProject(show.slug));
  const site = await withPhotoFiles(settings);
  const episodes = await fetchEpisodes(settings.rssFeed);
  const files = siteFiles(
    { url: await siteUrl(show), dashboard: DASHBOARD_ORIGIN },
    site.settings,
    site.photos,
    episodes
  );
  const { id } = await platform.hosting.deploy(projectId, files, target);
  const deployment = startDeployment(id, target, new Date());
  await saveDeployment(show.id, deployment);
  await saveShow({
    ...show,
    projectId,
    published: target === 'production' ? settings : show.published
  });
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
  const next = { ...show, feed: { ...show.feed, fingerprint } };
  await saveShow(next);
  // Rebuild what is published, not the unpublished draft.
  return deploy(next, 'production', show.published);
}
