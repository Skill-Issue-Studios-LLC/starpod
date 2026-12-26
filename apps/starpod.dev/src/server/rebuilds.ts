// What the hourly pass does about a rebuild that keeps failing: tries it less
// and less often, and tells the owner once.
import { emailOf, saveTold } from './db/store';
import { episodesIn, sameFingerprint } from './fingerprint';
import type { Deployment, Show } from './model';
import { DASHBOARD_ORIGIN, platform } from './platform';

const HOUR_MS = 60 * 60_000;
/** Hours to wait after the first, second, third… failure in a row; the last holds from there on. */
const WAIT_HOURS = [0, 2, 4, 8, 16, 24];
/** Passes are an hour apart, give or take, and the wait counts from the build's start. */
const SLACK_MS = HOUR_MS / 2;
/** Failures in a row before the owner hears: one is often a passing problem. */
const TELL_AFTER = 2;

type FailedBuild = Extract<Deployment, { state: 'error' }>;
export type FailedRebuild = FailedBuild & { failed: NonNullable<FailedBuild['failed']> };

/**
 * The newest build of the settings version `seq`, if it failed. A Publish
 * has a version of its own, so one that failed says nothing about these. An
 * offline page starts the count over: bringing the site back is a new attempt.
 */
export function failedRebuild(newestFirst: Deployment[], seq: number): FailedRebuild | undefined {
  for (const d of newestFirst) {
    if (d.state === 'error' && d.failed?.seq === seq) return { ...d, failed: d.failed };
    if (d.state === 'ready' && (d.offline || d.publishes?.seq === seq)) return undefined;
  }
  return undefined;
}

type Inputs = { fingerprint: string; siteUrl: string };

/**
 * Whether `wanted` is the same feed for the same address as `failed` was
 * built from. An edit counts only if the last pass read it too (`lastRead`):
 * a feed that differs on every read would never wait.
 */
export function sameInputs(failed: Inputs, wanted: Inputs, lastRead: string | undefined): boolean {
  if (failed.siteUrl !== wanted.siteUrl) return false;
  if (wanted.fingerprint === lastRead) return sameFingerprint(failed.fingerprint, wanted.fingerprint);
  return episodesIn(failed.fingerprint) === episodesIn(wanted.fingerprint);
}

/** Whether to build again after `failed`: at once for a changed feed or address, else after its wait. */
export function retryDue(
  failed: FailedRebuild['failed'],
  wanted: Inputs,
  lastRead: string | undefined,
  now: number
): boolean {
  if (!sameInputs(failed, wanted, lastRead)) return true;
  const hours = WAIT_HOURS[Math.min(failed.count, WAIT_HOURS.length) - 1];
  return now - Date.parse(failed.startedAt) >= hours * HOUR_MS - SLACK_MS;
}

/**
 * Emails the owner that the site isn't updating, once per publication, and
 * once more if it then goes offline and can't come back. The notice is named
 * after the publication, not the build, so one that went out but could not be
 * noted is dropped when it is sent again for a later build. Never throws: one
 * that isn't sent is tried on the next pass.
 */
export async function tellOwner(show: Show, last: FailedRebuild, offline: boolean): Promise<void> {
  const { publication } = show;
  const news = offline ? 'offline' : 'stale';
  if (!publication || last.failed.count < TELL_AFTER) return;
  if (publication.told === 'offline' || publication.told === news) return;
  try {
    const email = await emailOf(show.ownerId);
    if (!email) return;
    await platform.mailer.sendRebuildFailing(email, {
      id: `${show.id}/${publication.build}/${news}`,
      show: show.feed.title,
      offline,
      message: last.message,
      settingsUrl: `${DASHBOARD_ORIGIN}/app/${show.slug}`
    });
    await saveTold(show.id, publication.build, news);
  } catch (error) {
    console.error(`[rebuilds] could not tell the owner of ${show.slug} that its builds fail`, error);
  }
}
