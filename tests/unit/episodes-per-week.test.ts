import { describe, expect, it } from 'vitest';

import { episodesPerWeek } from 'starpod/src/lib/episodes-per-week';

const on = (...days: Array<string>) =>
  days.map((day) => ({ published: Date.parse(day), undated: false }));

describe('episodesPerWeek', () => {
  it.each([
    ['newest first', on('2024-01-29', '2024-01-08', '2024-01-01')],
    ['oldest first', on('2024-01-01', '2024-01-08', '2024-01-29')],
    ['in no order', on('2024-01-01', '2024-01-29', '2024-01-08')]
  ])('counts a feed listed %s from its first and last dates', (_, episodes) => {
    expect(episodesPerWeek(episodes)).toBe('0.8');
  });

  it('says nothing without two dates to go by', () => {
    expect(episodesPerWeek([])).toBeUndefined();
    expect(episodesPerWeek(on('2024-01-01'))).toBeUndefined();
  });
});
