import * as v from 'valibot';

import { fetchPublic } from '../public-fetch';
import { type CodeHost, CodeUnavailable } from './types';

const TIMEOUT_MS = 10_000;

// The commit goes into a URL the site's build fetches.
const Ref = v.object({ object: v.object({ sha: v.pipe(v.string(), v.regex(/^[0-9a-f]{40}$/)) }) });
const Package = v.object({ dependencies: v.optional(v.record(v.string(), v.string()), {}) });

/** Public repos on GitHub. A `token` only raises its hourly request limit, from 60. */
export function githubCode(token: string | undefined): CodeHost {
  /** What `read` makes of GitHub's answer, with every way it can fail told as one. */
  async function ask<T>(what: string, request: () => Promise<Response>, read: (response: Response) => Promise<T>): Promise<T> {
    try {
      const response = await request();
      if (!response.ok && response.status !== 404) throw new Error(`it answered ${response.status}`);
      return await read(response);
    } catch (error) {
      if (error instanceof CodeUnavailable) throw error;
      const why = error instanceof Error ? error.message : String(error);
      throw new CodeUnavailable(`Could not read ${what} from GitHub: ${why}. Try again in a moment.`, { cause: error });
    }
  }

  return {
    headOf: ({ repo, branch }) =>
      ask(
        `the latest commit of ${repo}`,
        () =>
          fetch(
            `https://api.github.com/repos/${repo}/git/ref/heads/${branch.split('/').map(encodeURIComponent).join('/')}`,
            {
              headers: {
                accept: 'application/vnd.github+json',
                ...(token && { authorization: `Bearer ${token}` })
              },
              signal: AbortSignal.timeout(TIMEOUT_MS)
            }
          ),
        async (response) => {
          if (response.status === 404) {
            throw new CodeUnavailable(`GitHub has no public repo ${repo} with a branch named ${branch}.`);
          }
          return v.parse(Ref, await response.json()).object.sha;
        }
      ),

    dependenciesAt: (repo, sha) =>
      ask(
        `the package.json of ${repo}`,
        () =>
          fetchPublic(`https://raw.githubusercontent.com/${repo}/${sha}/package.json`, {
            timeout: TIMEOUT_MS,
            maxBytes: 1024 * 1024
          }),
        async (response) =>
          response.status === 404 ? {} : v.parse(Package, await response.json()).dependencies
      )
  };
}
