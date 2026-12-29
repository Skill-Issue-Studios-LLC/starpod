import type { BaseIssue } from 'valibot';

/** Valibot's issues as an indented list, each with the path it is at. */
export const listProblems = (issues: ReadonlyArray<BaseIssue<unknown>>): string =>
  issues
    .map((issue) => {
      const path = issue.path?.map((segment) => segment.key).join('.');
      return `  - ${path ? `${path}: ` : ''}${issue.message}`;
    })
    .join('\n');
