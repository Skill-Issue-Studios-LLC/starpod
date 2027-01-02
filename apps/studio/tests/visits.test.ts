import { afterEach, expect, test, vi } from 'vitest';

import { everyStep, spanOf, visitedEpisodes, type Visits } from '../src/lib/visits';
import { platform } from '../src/server/platform';
import { visitsOf } from '../src/server/visits';

afterEach(() => vi.restoreAllMocks());

const counted = (visitors: number): Visits => ({
  by: 'day',
  steps: [{ start: '2026-12-31T00:00:00.000Z', visitors, pageviews: visitors }],
  paths: [],
  referrers: [],
  countries: []
});

test('a span is whole UTC days or months, today’s included', () => {
  const now = new Date('2026-03-05T23:30:00Z');
  expect(spanOf('7d', now)).toEqual({ since: new Date('2026-02-27T00:00:00Z'), until: now, by: 'day' });
  expect(spanOf('12mo', now)).toEqual({ since: new Date('2025-04-01T00:00:00Z'), until: now, by: 'month' });
  expect(everyStep(spanOf('7d', now), [])).toHaveLength(7);
  expect(everyStep(spanOf('30d', now), [])).toHaveLength(30);
  expect(everyStep(spanOf('12mo', now), []).map(({ start }) => start.slice(0, 7))).toEqual([
    '2025-04', '2025-05', '2025-06', '2025-07', '2025-08', '2025-09', '2025-10', '2025-11', '2025-12', '2026-01', '2026-02', '2026-03'
  ]);
});

test('episodes are found by their pages, however the browser wrote the address', () => {
  const episodes = [{ slug: 'one' }, { slug: 'café' }, { slug: 'unvisited' }, {}];
  const paths = [
    { name: '/', visitors: 50 },
    { name: '/one', visitors: 3 },
    { name: '/one/', visitors: 1 },
    { name: '/caf%C3%A9', visitors: 9 },
    { name: '/%', visitors: 2 }
  ];
  expect(visitedEpisodes(paths, episodes)).toEqual([
    { episode: { slug: 'café' }, visitors: 9 },
    { episode: { slug: 'one' }, visitors: 4 }
  ]);
});

test('counts are kept, but not their absence', async () => {
  const show = { projectId: `prj_${crypto.randomUUID()}` };
  const ask = vi
    .spyOn(platform.hosting, 'visits')
    .mockResolvedValueOnce(null)
    .mockResolvedValueOnce(counted(0))
    .mockResolvedValue(counted(5));
  expect(await visitsOf(show, '7d')).toBeNull();
  expect(await visitsOf(show, '7d')).toEqual(counted(0));
  expect(await visitsOf(show, '7d')).toEqual(counted(5));
  expect(await visitsOf(show, '7d')).toEqual(counted(5));
  expect(ask).toHaveBeenCalledTimes(3);
  await visitsOf(show, '30d');
  expect(ask).toHaveBeenCalledTimes(4);
  expect(await visitsOf({ projectId: null }, '7d')).toBeNull();
});

test('two shows whose keys the cache would hash alike keep their own counts', async () => {
  vi.spyOn(platform.hosting, 'visits').mockResolvedValueOnce(counted(1)).mockResolvedValueOnce(counted(2));
  expect(await visitsOf({ projectId: 'prj_27c8sk' }, '7d')).toEqual(counted(1));
  expect(await visitsOf({ projectId: 'prj_27eyk4' }, '7d')).toEqual(counted(2));
});
