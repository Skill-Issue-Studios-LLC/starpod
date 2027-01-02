// The one way a show's site gets built: Publish, a domain going live and
// the feed cron call deploy(), and a preview deployPreview().
import { waitUntil } from '@vercel/functions';

import { contactToken } from './contact-token';
import {
  buildingDeploymentIds,
  createdAtOf,
  deleteDeployment,
  deploymentsOf,
  domainsOf,
  getDeployment,
  getShow,
  moveDeployment,
  nextBuildSeq,
  publishIfNewer,
  recordedAs,
  recordSubmitted,
  renewLock,
  saveDeployment,
  updateShow
} from './db/store';
import { nextDeployment, startDeployment } from './deployment';
import { readEpisodes, type EpisodeRead } from './feed';
import { sameFingerprint, withoutHash } from './fingerprint';
import { releaseLock, waitForLock } from './lock';
import type { Deployment, FeedSnapshot, Publication, Show, ShowSettings } from './model';
import { canGoLive } from './plan';
import { DASHBOARD_ORIGIN, platform, SITES_DOMAIN } from './platform';
import { loaded } from './platform/on-first-call';
import { failedRebuild, retryDue, sameInputs, tellOwner } from './rebuilds';
import { siteFiles } from './site/files';
import type { SiteFile } from './platform/types';

/** Where the show is served: its live domain, else its starpod subdomain. */
export async function siteUrl(show: Show): Promise<string> {
  const live = (await domainsOf(show.id)).find(
    ({ domain }) => domain.state === 'live' || (domain.state === 'awaiting_dns' && domain.kept)
  );
  return `https://${live?.name ?? `${show.slug}.${SITES_DOMAIN}`}`;
}

/**
 * The show's hosting project, made and saved the first time it's needed.
 * Made under the submit lock: setting a project up sends a placeholder to
 * production, which must not land after a real build.
 */
export async function projectOf(show: Show): Promise<string> {
  if (show.projectId) return show.projectId;
  // Load the host's SDK before the lease starts, so loading can't outlast it.
  await loaded(platform.hosting);
  const token = crypto.randomUUID();
  if (!(await waitForLock('submit', show.id, token, 30_000))) {
    throw new Busy('Your site is being set up. Try again in a moment.');
  }
  try {
    const current = await getShow(show.id);
    if (current?.projectId) return current.projectId;
    // Still ours, renewed, right before the placeholder goes out: a holder
    // that stalled past the lease must not send it after a real build.
    const createdAt = await createdAtOf(show.id);
    if (!createdAt) throw new Error(`No show ${show.id}`);
    const projectId = await platform.hosting.ensureProject({ slug: show.slug, createdAt }, () =>
      renewLock('submit', show.id, token)
    );
    await updateShow(show.id, { projectId });
    return projectId;
  } finally {
    await releaseLock('submit', show.id, token);
  }
}

export class CannotGoLive extends Error {}

/** The show was claimed or deleted while a preview of it was being sent. */
export class NotOwned extends Error {}

/** A rebuild of the published settings that a newer publish overtook. */
export class Superseded extends Error {}

/**
 * Builds the settings as a preview, under the row limits.ts reserved for it
 * (`reserved`). If the show is claimed meanwhile, the build is not recorded
 * for its new owner (recordSubmitted).
 */
/** The host answered and turned the build down, so it never started. */
const refused = (error: unknown) => {
  const status = (error as { statusCode?: number } | null)?.statusCode ?? 0;
  return status >= 400 && status < 500 && status !== 408 && status !== 429;
};

export async function deployPreview(show: Show, settings: ShowSettings, reserved: string): Promise<Deployment> {
  let projectId: string;
  let files: SiteFile[];
  try {
    projectId = await projectOf(show);
    const { episodes } = await readEpisodes(settings.rssFeed);
    // It counts no visitors: the owner may not have seen the switch yet.
    files = siteFiles({ url: await siteUrl(show), dashboard: DASHBOARD_ORIGIN, contactToken: contactToken(show.id) }, { ...settings, analytics: false }, episodes);
    // Deleted while the feed was read: its project must get no more builds.
    if (!(await getShow(show.id))) throw new NotOwned();
  } catch (error) {
    // Nothing was sent, so nothing counts.
    await deleteDeployment(reserved);
    throw error;
  }
  let id: string;
  try {
    ({ id } = await platform.hosting.deploy(projectId, files, 'preview', reserved));
  } catch (error) {
    // Any other failure may have reached the host, so the reserved row stays
    // building and holds the next preview until refreshDeployment finds it on
    // the host or ages it into a failure.
    if (refused(error)) {
      await moveDeployment(reserved, 'building', {
        state: 'error',
        id: reserved,
        target: 'preview',
        message: 'The build could not be started. Try again.'
      });
    }
    throw error;
  }
  const deployment = startDeployment(id, 'preview', new Date());
  if (!(await recordSubmitted(show.id, reserved, deployment))) throw new NotOwned();
  return deployment;
}

type Check = (show: Show, deployments: Deployment[], fingerprint: string) => Promise<void>;
type BuildOptions = { read?: (url: string) => Promise<EpisodeRead>; check?: Check };

/**
 * Publishes the show: the given settings, the draft by default, or, given
 * `rebuilds` (the publication they came from, null for none recorded),
 * the published ones again for a new episode or address. It needs a plan
 * that may go live, and publishes once the build is ready: see
 * refreshDeployment. `read` gives the episodes of the settings' feed. `check`
 * runs as the last thing before the build is recorded, under the submit lock,
 * with the show and its builds as they are then and the fingerprint of the
 * feed it is built from, and stops it by throwing.
 */
export async function deploy(
  show: Show,
  settings: ShowSettings = show.draft,
  rebuilds?: Publication | null,
  { read = readEpisodes, check }: BuildOptions = {}
): Promise<Deployment> {
  const target = 'production';
  const refuse = () => new CannotGoLive('Subscribe to Standard to publish your site.');
  if (!canGoLive(show.plan)) throw refuse();
  const projectId = await projectOf(show);
  const { episodes, fingerprint } = await read(settings.rssFeed);
  let url = await siteUrl(show);
  let files = siteFiles({ url, dashboard: DASHBOARD_ORIGIN, contactToken: contactToken(show.id) }, settings, episodes);
  // Before the build is sent: Vercel serves the counting script only from
  // builds made with it on. The site goes live even if this fails, and the
  // next build tries again.
  if (settings.analytics) {
    await platform.hosting
      .countVisits(projectId)
      .catch((error) => console.error(`[hosting] could not count visits for ${projectId}:`, error));
  }

  // Production is checked and recorded under the show's submit lock, and
  // recorded as pending before the host hears of it, so a rebuild's check
  // sees every Publish that may have gone out before it, recorded or not.
  // A Publish waits its turn; a rebuild yields, and the cron tries again.
  await loaded(platform.hosting);
  const token = crypto.randomUUID();
  if (!(await waitForLock('submit', show.id, token, rebuilds === undefined ? 30_000 : 0))) {
    if (rebuilds !== undefined) throw new Superseded();
    throw new Busy('Another build of your site is starting. Try again in a moment.');
  }
  try {
    // Again now: a cancellation, a newer publish or another address may have
    // landed while the feed was read. Builds first, then the publication: a
    // build that turned ready in between shows up in one or the other.
    const deployments = await deploymentsOf(show.id);
    const current = await getShow(show.id);
    if (!current || !canGoLive(current.plan)) throw refuse();
    const nowUrl = await siteUrl(current);
    if (rebuilds !== undefined) {
      // A newer publish on its way, or this same rebuild already building
      // (a repeated webhook: same settings, same address) adds nothing. One
      // for a new address goes ahead.
      const seqOf = (d: Deployment) => ('publishes' in d ? (d.publishes?.seq ?? 0) : 0);
      const ahead = deployments.some(
        (d) =>
          d.state === 'building' &&
          d.target === 'production' &&
          (seqOf(d) > (rebuilds?.seq ?? 0) || (seqOf(d) === (rebuilds?.seq ?? 0) && 'publishes' in d && d.publishes?.siteUrl === nowUrl))
      );
      if (ahead || current.publication?.seq !== rebuilds?.seq) throw new Superseded();
    }
    await check?.(current, deployments, fingerprint);
    if (nowUrl !== url) {
      url = nowUrl;
      files = siteFiles({ url, dashboard: DASHBOARD_ORIGIN, contactToken: contactToken(show.id) }, settings, episodes);
    }
    const build = await nextBuildSeq(show.id);
    const seq = rebuilds === undefined ? build : (rebuilds?.seq ?? 0);
    const failed = rebuilds === undefined ? undefined : failedRebuild(deployments, seq)?.failed;
    // A new episode or address may be what fixes it, so its waits start over.
    const same = failed && sameInputs(failed, { fingerprint, siteUrl: url }, lastReadOf(current.feed, settings.rssFeed));
    const failedBefore = failed && { count: same ? failed.count : 0 };
    const publishes = { seq, build, settings, siteUrl: url, fingerprint, ...(failedBefore && { failedBefore }) };
    const pending: Deployment = { ...startDeployment(pendingId(token), target, new Date()), publishes };
    await saveDeployment(show.id, pending);
    // Still ours, renewed: a holder that stalled past the lease must not
    // submit after the one that took the lock over.
    if (!(await renewLock('submit', show.id, token))) {
      await deleteDeployment(pending.id);
      if (rebuilds !== undefined) throw new Superseded();
      throw new Busy('Another build of your site is starting. Try again in a moment.');
    }
    // The plan once more, as close to the host as it gets: billing saves a
    // cancellation without this lock, so one saved since the check above is
    // caught here. One saved after this is taken down by the hourly pass.
    const plan = (await getShow(show.id))?.plan;
    if (!plan || !canGoLive(plan)) {
      await deleteDeployment(pending.id);
      throw refuse();
    }
    // If this throws (refused, or accepted with the answer lost), the
    // pending row stays as it is: its settings version still holds off
    // older rebuilds until refreshDeployment ages it into a failure, still
    // unrecorded, so the show counts as one that may be serving. A Publish
    // waits for no building row, so the owner can retry at once.
    const { id } = await platform.hosting.deploy(projectId, files, target, pending.id);
    const deployment: Deployment = { ...startDeployment(id, target, new Date()), publishes };
    // If this fails the pending row stays, holding off rebuilds until the
    // cron gives up on it.
    await recordSubmitted(show.id, pending.id, deployment);
    return deployment;
  } finally {
    await releaseLock('submit', show.id, token);
  }
}

const PENDING = 'pending:';
/** A build recorded before it was submitted, whose host ID never came back. */
export const unrecorded = (id: string) => id.startsWith(PENDING);
export const pendingId = (token: string) => `${PENDING}${token}`;
/** How long a pending build holds off rebuilds before it counts as failed. */
const PENDING_MS = 10 * 60_000;
/** When a pending build's lost answer is looked for on the host: its upload is over by then. */
const LOOKUP_AFTER_MS = 2 * 60_000;

/** Another production build of the show is being submitted. */
export class Busy extends Error {}

/** One of limits.ts's caps was reached while the build was being prepared. */
export class OverLimit extends Error {
  constructor(readonly refusal: { message: string; retryAfterSeconds: number }) {
    super(refusal.message);
  }
}

/**
 * Rebuilds what is published, never the unpublished draft. Null when
 * nothing is published, or a newer publish is on its way or live.
 */
export async function rebuildPublished(show: Show, options?: BuildOptions): Promise<Deployment | null> {
  if (!show.published) return null;
  try {
    return await deploy(show, show.published, show.publication, options);
  } catch (error) {
    if (error instanceof Superseded) return null;
    throw error;
  }
}

/**
 * Asks the host how a building deployment is doing and stores the answer.
 * A production build that turns ready publishes its settings, unless
 * newer settings are published already. A build that the host no longer has,
 * such as one deleted there by hand, counts as failed: one still marked
 * building would hold off every rebuild, and the offline page, for good.
 */
export async function refreshDeployment(id: string): Promise<Deployment | undefined> {
  const stored = await getDeployment(id);
  if (!stored) return undefined;
  const { showId, ...deployment } = stored;
  if (deployment.state !== 'building') return deployment;
  const age = Date.now() - Date.parse(deployment.startedAt);
  if (unrecorded(id)) {
    // Submitted, its answer lost: the host has the build under this ref if
    // it took it, and then it is tracked like any other.
    if (age < LOOKUP_AFTER_MS) return deployment;
    const projectId = (await getShow(showId))?.projectId;
    const found = projectId
      ? await platform.hosting.findDeployment(projectId, id, Date.parse(deployment.startedAt) - 60_000)
      : null;
    if (found) {
      const recorded = await recordSubmitted(showId, id, { ...deployment, id: found.id });
      return refreshDeployment(recorded ? found.id : id);
    }
    if (age < PENDING_MS) return deployment;
  }
  const status = unrecorded(id)
    ? // Not on the host ten minutes on: it never took the build.
      ({ state: 'error', message: 'This build never started. Try again.' } as const)
    : await platform.hosting.deploymentStatus(id);
  if (!status && age < PENDING_MS) return deployment;
  const next = nextDeployment(deployment, status ?? { state: 'error', message: 'This build was stopped before it finished. Try again.' });
  if (next === deployment) return next;
  if (next.state === 'ready' && deployment.publishes) {
    await publishIfNewer(showId, deployment.publishes);
  }
  if (await moveDeployment(id, deployment.state, next)) return next;
  // Settled or deleted meanwhile, or recorded under the host's ID: answer
  // with what it is now.
  return refreshDeployment((await recordedAs(showId, id)) ?? id);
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

type Hosted = Show & { projectId: string };

/**
 * Whether the show's project may serve a site: it has published, or a
 * production build went out that the host didn't report failed (one whose
 * ID never came back may have been built all the same).
 */
export const mayServe = (show: Show, deployments: Deployment[]): boolean =>
  show.publication !== null ||
  deployments.some((d) => d.target === 'production' && (d.state !== 'error' || unrecorded(d.id)));

/**
 * What production serves, as the host reports it: the published build, an
 * offline page, or anything else (such as an older build). Asked of
 * the host because a stalled request can land after a later one, so
 * Studio's own records can't say. Null while a production build settles.
 * A target that failed is 'failed', whatever it was meant to be, so a stuck
 * or failed one is acted on rather than waited for.
 */
async function serving(show: Hosted, deployments: Deployment[]) {
  if (deployments.some((d) => d.target === 'production' && d.state === 'building')) return null;
  const current = await platform.hosting.productionDeployment(show.projectId);
  if (!current || current.state === 'building') return null;
  if (current.state === 'failed') return 'failed';
  const row = deployments.find((d) => d.id === current.id);
  if (row?.offline) return 'offline';
  const published = row?.state === 'ready' && show.publication && row.publishes?.build === show.publication.build;
  return published ? 'published' : 'other';
}

/**
 * Takes a published show whose plan ended offline: production gets the
 * offline page, recorded like any build, and the published settings stay, so
 * subscribing again rebuilds the site as it was.
 * Null when there is nothing to do, or production is still settling: the
 * hourly pass looks again, and sends it again until production serves it.
 */
export async function takeOffline(showId: string): Promise<Deployment | null> {
  const lapsed = (show: Show | undefined): show is Hosted =>
    show !== undefined && Boolean(show.projectId) && !canGoLive(show.plan);
  if (!lapsed(await getShow(showId))) return null;
  const token = crypto.randomUUID();
  if (!(await waitForLock('submit', showId, token, 0))) return null;
  try {
    const deployments = await deploymentsOf(showId);
    const current = await getShow(showId);
    if (!lapsed(current) || !mayServe(current, deployments)) return null;
    const now = await serving(current, deployments);
    if (now === null || now === 'offline') return null;
    const pending: Deployment = { ...startDeployment(pendingId(token), 'production', new Date()), offline: true };
    await saveDeployment(showId, pending);
    // The plan once more, as close to the host as it gets: a renewal saved
    // since the check above would find this site still published and leave
    // it, and this page would then take a paid site offline.
    if (!(await renewLock('submit', showId, token)) || !lapsed(await getShow(showId))) {
      await deleteDeployment(pending.id);
      return null;
    }
    // If this throws, the pending row stays, as in deploy(): Vercel may have
    // taken the page, and only this row says that what it serves is one.
    const { id } = await platform.hosting.takeOffline(current.projectId, pending.id);
    const deployment: Deployment = { ...startDeployment(id, 'production', new Date()), offline: true };
    await recordSubmitted(showId, pending.id, deployment);
    return deployment;
  } finally {
    await releaseLock('submit', showId, token);
  }
}

/**
 * Whether a show that may go live serves something other than its published
 * build, and whether that is the offline page.
 */
async function outOfPlace(show: Show, deployments: Deployment[]): Promise<{ replaced: boolean; offline: boolean }> {
  if (!show.projectId || !show.publication) return { replaced: false, offline: false };
  const now = await serving({ ...show, projectId: show.projectId }, deployments);
  // A failed target never went live: visitors still get the last build that was ready.
  const lastReady = deployments.find((d) => d.target === 'production' && d.state === 'ready');
  return {
    replaced: now !== null && now !== 'published',
    offline: now === 'offline' || (now === 'failed' && Boolean(lastReady?.offline))
  };
}

/**
 * A `check` for a rebuild that Studio starts by itself: the same rebuild may
 * have been published since the show was looked at, so it looks again.
 */
const ifStill =
  (stale: (...now: Parameters<Check>) => Promise<boolean>): Check =>
  async (...now) => {
    if (!(await stale(...now))) throw new Superseded();
  };

/**
 * Brings the site in line with the plan after a billing event: offline once
 * the plan has ended, rebuilt once a show may go live again and production
 * serves anything but its published build. The hourly pass does the same
 * (takeOffline, redeployIfStale) if this fails.
 */
export async function syncWithPlan(showId: string): Promise<void> {
  const show = await getShow(showId);
  if (!show) return;
  if (!canGoLive(show.plan)) await takeOffline(showId);
  else {
    const replaced = async (show: Show, deployments: Deployment[]) => (await outOfPlace(show, deployments)).replaced;
    if (await replaced(show, await deploymentsOf(showId))) {
      // A new address too: its own rebuild gave way to this one if it came while this one held the lock.
      const stale = async (show: Show, deployments: Deployment[]) =>
        show.publication?.siteUrl !== (await siteUrl(show)) || (await replaced(show, deployments));
      await rebuildPublished(show, { check: ifStill(stale) });
    }
  }
}

/** What the last hourly pass read at `url`: the show may have been published from another feed since. */
const lastReadOf = ({ read }: FeedSnapshot, url: string) => (read?.url === url ? read.fingerprint : undefined);

/**
 * Rebuilds a live show whose site is out of date: its published feed has a
 * new episode or an edit, its address changed since its published build (a
 * domain went live or was removed, and that rebuild failed), or production serves
 * something else, such as the offline page, and it may go live again. The fingerprint and address are saved only once
 * the build is ready, so a failed build is tried again on a later pass: each
 * failure in a row waits longer (retryDue), unless there is a changed feed
 * or address to build or the site is offline, and the owner is told once.
 * An edit is built once two reads in a row have it: a feed that differs on
 * every read, for a reason fingerprint.ts doesn't know, never is.
 * `fingerprint` is of the pass's read, and `read` gives its episodes. `checked`
 * is the show as it was before that read: one published since may be from a
 * newer read or another feed, so it is left to the next pass.
 */
export async function redeployIfStale(
  showId: string,
  fingerprint: string,
  // The feed as it is now: one read minutes ago may lack the episode this is for.
  read = (url: string) => readEpisodes(url, 0),
  checked?: Show
) {
  const publishedSince = (show: Show) => checked !== undefined && show.publication?.build !== checked.publication?.build;
  const show = await getShow(showId);
  if (!show?.published || !canGoLive(show.plan)) return null;
  if (publishedSince(show)) return null;
  // One rebuild at a time: the next pass looks again once it settles.
  const deployments = await deploymentsOf(showId);
  if (deployments.some((d) => d.target === 'production' && d.state === 'building')) return null;
  const url = await siteUrl(show);
  const { replaced, offline } = await outOfPlace(show, deployments);
  const moved = replaced || show.publication?.siteUrl !== url;
  const { feed } = show;
  const behind = async (show: Show, fingerprint: string) =>
    !sameFingerprint(show.feed.fingerprint, fingerprint) || show.publication?.siteUrl !== (await siteUrl(show));
  if (!replaced && !(await behind(show, fingerprint))) return null;
  const last = failedRebuild(deployments, show.publication?.seq ?? 0);
  // Whether or not this version is built: the site is behind the feed either way.
  // Resend may take a minute to answer, and the other shows need the pass's time.
  if (last) waitUntil(tellOwner(show, last, offline));
  const lastRead = lastReadOf(feed, show.published.rssFeed);
  const newEpisode = withoutHash(feed.fingerprint) !== withoutHash(fingerprint);
  if (!moved && !newEpisode && lastRead !== fingerprint) return null;
  if (last && !offline && !retryDue(last.failed, { fingerprint, siteUrl: url }, lastRead, Date.now())) {
    return null;
  }
  return rebuildPublished(show, {
    read,
    check: ifStill(
      async (show, deployments, builtFrom) =>
        !publishedSince(show) && ((await behind(show, builtFrom)) || (await outOfPlace(show, deployments)).replaced)
    )
  });
}
