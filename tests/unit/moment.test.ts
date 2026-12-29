import { describe, expect, it } from 'vitest';

import { formatMoment, momentUrl, parseTime, readMoment } from 'starpod/src/lib/moment';

describe('parseTime', () => {
  it.each([
    ['754', 754],
    ['754s', 754],
    ['754.9', 754],
    ['12m34s', 754],
    ['12m34', 754],
    ['12m', 720],
    ['1h2m3s', 3723],
    ['1H', 3600],
    ['12:34', 754],
    ['1:02:03', 3723],
    [' 754 ', 754],
    ['0', 0]
  ])('reads %s', (text, seconds) => expect(parseTime(text)).toBe(seconds));

  it.each(['', ' ', 'soon', '-5', '12x', 's', '1e3', '1:2:3:4', '9'.repeat(30), null, undefined])(
    'refuses %s',
    (text) => expect(parseTime(text)).toBeUndefined()
  );
});

describe('readMoment', () => {
  it('reads a moment, a clip, and a clip from the very start', () => {
    expect(readMoment('?t=12m34s')).toEqual({ start: 754 });
    expect(readMoment('?utm=x&t=754&end=790')).toEqual({ start: 754, end: 790 });
    expect(readMoment('?t=0&end=30')).toEqual({ start: 0, end: 30 });
  });

  it('drops an end that is not after the start, and an end alone', () => {
    expect(readMoment('?t=754&end=754')).toEqual({ start: 754 });
    expect(readMoment('?t=754&end=soon')).toEqual({ start: 754 });
    expect(readMoment('?end=790')).toBeUndefined();
    expect(readMoment('')).toBeUndefined();
  });
});

describe('momentUrl', () => {
  it('names the moment in the query, and what it reads back is the same', () => {
    const url = momentUrl('https://show.example/episode?utm=x#notes', { start: 754, end: 790 }, 'transcript');
    expect(url).toBe('https://show.example/episode?t=754&end=790#transcript');
    expect(readMoment(new URL(url).search)).toEqual({ start: 754, end: 790 });
  });

  it('is the plain page without a moment', () => {
    expect(momentUrl('https://show.example/episode?t=5#notes')).toBe('https://show.example/episode');
  });
});

it('formats a moment and a clip', () => {
  expect(formatMoment({ start: 754 })).toBe('12:34');
  expect(formatMoment({ start: 3590, end: 3661 })).toBe('59:50 to 1:01:01');
});
