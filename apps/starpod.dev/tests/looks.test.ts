import { describe, expect, test } from 'vitest';

import { ACCENTS, DEFAULT_ACCENT, themeFromParams } from '../src/lib/looks';

const theme = (search: string) => themeFromParams(new URLSearchParams(search));

describe('the theme a preview link carries', () => {
  test('is what it names', () => {
    expect(theme('accent=165&mode=dark')).toEqual({ accent: 165, mode: 'dark' });
  });

  test.each([
    ['nothing', ''],
    ['an empty hue', 'accent='],
    ['a hue that is no number', 'accent=teal'],
    ['a hue off the wheel', 'accent=400'],
    ['a negative hue', 'accent=-10']
  ])('falls back to the first preset for %s', (_what, search) => {
    expect(theme(search).accent).toBe(DEFAULT_ACCENT);
  });

  test('starts on a color the picker offers', () => {
    expect(ACCENTS.map(({ hue }) => hue)).toContain(DEFAULT_ACCENT);
  });

  test.each([['mode='], ['mode=sepia'], ['']])('falls back to following the device for %s', (search) => {
    expect(theme(search).mode).toBe('system');
  });
});
