import { expect, test } from 'vitest';

import { everyProject } from '../e2e-staging/cleanup';

test('every page of projects is read when Vercel pages by timestamp', async () => {
  const pages: Record<string, { projects: string[]; pagination: { next: number | null } }> = {
    start: { projects: ['a', 'b'], pagination: { next: 300 } },
    300: { projects: ['c'], pagination: { next: 100 } },
    100: { projects: ['d'], pagination: { next: null } }
  };
  const asked: unknown[] = [];
  const projects = await everyProject(async (page) => {
    asked.push(page);
    return pages[page.until ?? 'start'];
  });
  expect(projects).toEqual(['a', 'b', 'c', 'd']);
  expect(asked).toEqual([{}, { until: 300 }, { until: 100 }]);
});

test('every page of projects is read when Vercel pages by continuation token', async () => {
  const pages: Record<string, { projects: string[]; pagination: { next: string | null } }> = {
    start: { projects: ['a'], pagination: { next: 'tok1' } },
    tok1: { projects: ['b'], pagination: { next: 'tok2' } },
    tok2: { projects: ['c'], pagination: { next: null } }
  };
  const asked: unknown[] = [];
  const projects = await everyProject(async (page) => {
    asked.push(page);
    return pages[page.from ?? 'start'];
  });
  expect(projects).toEqual(['a', 'b', 'c']);
  expect(asked).toEqual([{}, { from: 'tok1' }, { from: 'tok2' }]);
});
