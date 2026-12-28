import type { SiteCode } from './model';
import { platform } from './platform';

/** A show's own code at one commit, and what it needs installed. */
export type PinnedCode = { repo: string; sha: string; dependencies: Record<string, string> };

/** The branch's latest commit, for a show with code of its own. */
export async function pinCode(code: SiteCode | null): Promise<PinnedCode | undefined> {
  if (!code) return undefined;
  const sha = await platform.code.headOf(code);
  return { repo: code.repo, sha, dependencies: await platform.code.dependenciesAt(code.repo, sha) };
}

/** What a build records of its code, to tell when there is newer. */
export const codeVersion = ({ repo, sha }: Pick<PinnedCode, 'repo' | 'sha'>) => `${repo}@${sha}`;
