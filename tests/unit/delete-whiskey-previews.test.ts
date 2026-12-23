// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { main, previewsToDelete } from '../../.github/scripts/delete-whiskey-previews.mjs';

/**
 * What GET /v7/deployments lists, in the shape Vercel documents
 * (https://vercel.com/docs/rest-api/deployments/list-deployments): a
 * preview's target is null, and meta's values are strings.
 */
const deployment = (uid: string, createdAt: number, fields: object = {}) => ({
  uid,
  name: 'www-starpod',
  projectId: 'prj_www',
  url: `www-starpod-${uid}-shipshapecode.vercel.app`,
  created: createdAt,
  createdAt,
  readyState: 'READY',
  target: null as string | null,
  meta: { starpodPr: '12', starpodSha: 'abc' } as Record<string, string> | undefined,
  ...fields
});

const listed = [
  deployment('newest', 500),
  deployment('building', 450, { readyState: 'BUILDING' }),
  deployment('previous', 400),
  deployment('failed', 300, { readyState: 'ERROR' }),
  deployment('gone', 250, { readyState: 'DELETED' }),
  deployment('production', 200, { target: 'production', meta: { githubCommitRef: 'main' } }),
  deployment('promoted', 190, { target: 'production' }),
  deployment('staging', 180, { target: 'staging' }),
  deployment('unknown-target', 170, { target: 'something-new' }),
  deployment('pr-120', 160, { meta: { starpodPr: '120' } }),
  deployment('pr-1', 150, { meta: { starpodPr: '1' } }),
  deployment('own-preview', 140, { meta: { githubPrId: '12' } }),
  deployment('no-meta', 130, { meta: undefined })
];
const ids = (deployments: { uid: string }[]) => deployments.map(({ uid }) => uid);

describe('previewsToDelete', () => {
  it('takes every preview of a closed pull request, and nothing else', () => {
    expect(ids(previewsToDelete(listed, { pr: '12' }))).toEqual(['newest', 'building', 'previous', 'failed']);
  });

  it('keeps the new preview, and any newer than it', () => {
    const keep = (uid: string) => `https://www-starpod-${uid}-shipshapecode.vercel.app`;
    expect(ids(previewsToDelete(listed, { pr: '12', keep: keep('newest') }))).toEqual(['building', 'previous', 'failed']);
    expect(ids(previewsToDelete(listed, { pr: '12', keep: keep('previous') }))).toEqual(['failed']);
  });

  it('deletes nothing when the new preview is not listed', () => {
    expect(() => previewsToDelete(listed, { pr: '12', keep: 'https://elsewhere.vercel.app' })).toThrow(/none are deleted/);
  });
});

describe('the script', () => {
  const requests: { method: string; url: URL }[] = [];
  let refuse: string | undefined;

  beforeEach(() => {
    requests.length = 0;
    refuse = undefined;
    vi.stubEnv('VERCEL_TOKEN', 'token');
    vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.stubGlobal('fetch', async (input: string, init?: RequestInit) => {
      const url = new URL(input);
      const method = init?.method ?? 'GET';
      requests.push({ method, url });
      if (method === 'DELETE') {
        return refuse && url.pathname.endsWith(refuse)
          ? new Response('no', { status: 500 })
          : Response.json({ state: 'DELETED' });
      }
      const until = url.searchParams.get('until');
      return Response.json(
        until
          ? { deployments: listed.slice(3), pagination: { count: 10, next: null, prev: 400 } }
          : { deployments: listed.slice(0, 3), pagination: { count: 3, next: 400, prev: 500 } }
      );
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });
  const deleted = () => requests.filter((r) => r.method === 'DELETE').map((r) => r.url.pathname.split('/').pop());

  it('asks for this pull request’s deployments, reads every page, and deletes its previews', async () => {
    await main(['--pr', '12']);
    expect(requests[0]!.url.searchParams.get('meta-starpodPr')).toBe('12');
    expect(requests[0]!.url.searchParams.get('projectId')).toBe('www-starpod');
    expect(requests[1]!.url.searchParams.get('until')).toBe('400');
    expect(deleted()).toEqual(['newest', 'building', 'previous', 'failed']);
  });

  it('carries on past one it cannot delete, then fails', async () => {
    refuse = 'building';
    await expect(main(['--pr', '12'])).rejects.toThrow('1 preview(s) were not deleted');
    expect(deleted()).toEqual(['newest', 'building', 'previous', 'failed']);
  });

  it('deletes nothing on a dry run', async () => {
    await main(['--pr', '12', '--dry-run']);
    expect(deleted()).toEqual([]);
  });

  it.each([[[]], [['--pr', '']], [['--pr', 'abc']], [['--pr', '12', '--keep', '']]])('refuses %j', async (args) => {
    await expect(main(args)).rejects.toThrow();
    expect(requests).toEqual([]);
  });
});
