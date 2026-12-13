import { expect, test } from 'vitest';

import { sameSettings } from '../src/components/settings/builds';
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
