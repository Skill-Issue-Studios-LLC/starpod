// What the hourly pass does about a rebuild that keeps failing: tries it less
// and less often, and tells the owner once.
import { emailOf, saveDeployment } from './db/store';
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
 * offline page ends the streak: its owner heard at most that the site wasn't
 * updating, not that it can't come back.
 *
 * It counts as told if any failure in its row was: that is saved once the
 * email is out, and by then the next build may have begun.
 */
export function failedRebuild(newestFirst: Deployment[], seq: number): FailedRebuild | undefined {
  let newest: FailedRebuild | undefined;
  for (const d of newestFirst) {
    if (d.state === 'error' && d.failed?.seq === seq) {
      newest ??= { ...d, failed: d.failed };
      if (d.failed.told) return { ...newest, failed: { ...newest.failed, told: true } };
    }
    if (d.state === 'ready' && (d.offline || d.publishes?.seq === seq)) break;
  }
  return newest;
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
 * Emails the owner that the site isn't updating, once for the failures in a
 * row. Never throws: one that isn't sent is tried on the next pass.
 */
export async function tellOwner(show: Show, last: FailedRebuild, offline: boolean): Promise<void> {
  const { failed } = last;
  if (failed.told || failed.count < TELL_AFTER) return;
  try {
    const email = await emailOf(show.ownerId);
    if (!email) return;
    await platform.mailer.sendRebuildFailing(email, {
      build: last.id,
      show: show.feed.title,
      offline,
      message: last.message,
      settingsUrl: `${DASHBOARD_ORIGIN}/app/${show.slug}`
    });
    await saveDeployment(show.id, { ...last, failed: { ...failed, told: true } });
  } catch (error) {
    console.error(`[rebuilds] could not tell the owner of ${show.slug} that its builds fail`, error);
  }
}
