import { expect, test, vi } from 'vitest';

import { sameSettings } from '../src/lib/same-settings';
import { hue, type ShowSettings } from '../src/server/model';

const settings: ShowSettings = {
  blurb: 'b',
  description: 'd',
  people: [],
  sponsors: [],
  platforms: { apple: 'https://podcasts.apple.com/x' },
  rssFeed: 'https://example.com/feed.xml',
  theme: { accent: hue(292), mode: 'system' },
  analytics: true
};

test('a checkout intent matches only the same draft, every field of it', () => {
  const reordered = Object.fromEntries(Object.entries(settings).reverse()) as ShowSettings;
  expect(sameSettings(settings, reordered)).toBe(true);
  // A field the change list leaves out still counts.
  expect(sameSettings(settings, { ...settings, platforms: { ...settings.platforms, appleIdNumber: '123' } })).toBe(false);
});

test('a checkout intent is carried out only for the owner who pressed Publish', async () => {
  const items = new Map<string, string>();
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key)
  });
  const { rememberCheckoutIntent, takeCheckoutIntent } = await import('../src/components/settings/builds');
  rememberCheckoutIntent('s1', 'u1', settings);
  // Whoever claimed the show in the same tab doesn't consume it.
  expect(takeCheckoutIntent('s1', 'u2')).toBeNull();
  expect(takeCheckoutIntent('s1', 'u1')).toEqual(settings);
  // Once.
  expect(takeCheckoutIntent('s1', 'u1')).toBeNull();
  vi.unstubAllGlobals();
});
