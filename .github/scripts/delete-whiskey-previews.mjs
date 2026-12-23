// Deletes a pull request's whiskey.fm previews from the www-starpod Vercel
// project: all of them, or with --keep, those older than the one at that URL.
//
//   VERCEL_TOKEN=… node .github/scripts/delete-whiskey-previews.mjs --pr 12 [--keep https://…vercel.app] [--dry-run]
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const API = 'https://api.vercel.com';
const PROJECT = { projectId: 'www-starpod', slug: 'shipshapecode' };

/**
 * The previews to delete, of `deployments` as Vercel lists them. Vercel is
 * asked only for this pull request's, but whiskey.fm's production shares the
 * project, so each one must say so itself: its own `starpodPr`, and a target
 * that is a preview's (null). Anything else, known or not, stays.
 *
 * @param {any[]} deployments
 * @param {{ pr: string, keep?: string }} options
 */
export function previewsToDelete(deployments, { pr, keep }) {
  const previews = deployments.filter(
    (d) => d.meta?.starpodPr === pr && (d.target ?? null) === null && d.readyState !== 'DELETED'
  );
  if (keep === undefined) return previews;
  const kept = previews.find((d) => d.url === new URL(keep).host);
  if (!kept) throw new Error(`${keep} is not among pull request ${pr}'s previews, so none are deleted.`);
  return previews.filter((d) => d.createdAt < kept.createdAt);
}

async function call(path, query, init) {
  const response = await fetch(`${API}${path}?${new URLSearchParams(query)}`, {
    ...init,
    headers: { authorization: `Bearer ${process.env.VERCEL_TOKEN}` },
    signal: AbortSignal.timeout(30_000)
  });
  if (!response.ok) {
    throw new Error(`${init?.method ?? 'GET'} ${path}: ${response.status} ${await response.text()}`);
  }
  return response.json();
}

async function listPreviews(pr) {
  const deployments = [];
  let until;
  do {
    const page = await call('/v7/deployments', {
      ...PROJECT,
      'meta-starpodPr': pr,
      limit: '100',
      ...(until && { until })
    });
    deployments.push(...page.deployments);
    until = page.pagination.next;
  } while (until);
  return deployments;
}

export async function main(args) {
  const { values } = parseArgs({
    args,
    options: { pr: { type: 'string' }, keep: { type: 'string' }, 'dry-run': { type: 'boolean' } }
  });
  if (!/^[1-9]\d*$/.test(values.pr ?? '')) throw new Error('Pass --pr with a pull request number.');
  if (values.keep === '') throw new Error('--keep is empty.');
  if (!process.env.VERCEL_TOKEN) throw new Error('Set VERCEL_TOKEN.');

  const doomed = previewsToDelete(await listPreviews(values.pr), { pr: values.pr, keep: values.keep });
  console.log(`${doomed.length} preview(s) of pull request ${values.pr} to delete.`);
  let failed = 0;
  for (const { uid, url } of doomed) {
    if (values['dry-run']) {
      console.log(`would delete ${uid} ${url}`);
      continue;
    }
    try {
      await call(`/v13/deployments/${encodeURIComponent(uid)}`, { slug: PROJECT.slug }, { method: 'DELETE' });
      console.log(`deleted ${uid} ${url}`);
    } catch (error) {
      failed += 1;
      console.log(`::warning::could not delete ${uid}: ${error.message.replaceAll('\n', ' ')}`);
    }
  }
  if (failed) throw new Error(`${failed} preview(s) were not deleted.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main(process.argv.slice(2));
}
