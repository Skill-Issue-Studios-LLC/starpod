import { beforeEach, expect, it, vi } from 'vitest';

beforeEach(() => {
  localStorage.clear();
  vi.resetModules();
});

const rateAfter = async (stored: string | null) => {
  if (stored !== null) {
    localStorage.setItem('starpod:rate', stored);
  }
  return (await import('starpod/src/components/state')).playbackRate.value;
};

it.each([
  ['1.5', 1.5],
  ['0.75', 0.75],
  [null, 1],
  ['"fast"', 1],
  ['0', 1],
  ['99', 1],
  ['not json', 1]
])('a stored speed of %s starts the next visit at %s', async (stored, rate) => {
  expect(await rateAfter(stored)).toBe(rate);
});
