import { createHash } from 'node:crypto';

import { type CodeHost, CodeUnavailable } from '../types';

/** Every repo exists, at a commit made up from its name, but one named "missing". */
export const fakeCode: CodeHost = {
  async headOf({ repo, branch }) {
    if (repo.endsWith('/missing')) {
      throw new CodeUnavailable(`GitHub has no public repo ${repo} with a branch named ${branch}.`);
    }
    return createHash('sha1').update(`${repo}#${branch}`).digest('hex');
  },
  async dependenciesAt() {
    return {};
  }
};
