import type { StarpodConfig } from 'starpod/config';

import { archived, featured } from './feed/episodes';

const { firstTimer, hero, sections } = featured;

/**
 * One listed by hand, one matched by title, one that no episode is in. (Not
 * collections.ts: Vite's dev server would answer /collections with it.)
 */
export const collections = [
  {
    slug: 'start-here',
    title: 'Start here',
    intro: `New to the show? **Three episodes** to begin with, and [who we are](/about).<!-- Changes in spring. -->

## Who it is for

- New listeners
- Web developers`,
    description: 'Three episodes to begin with.',
    // By slug and by feed id, oldest first; the third names no episode.
    episodes: [firstTimer.slug, sections.guid, 'no-such-episode', hero.guid]
  },
  // The listed one has no number.
  { slug: 'css', title: 'CSS', episodes: [archived(3).slug], match: ['css', 'markdown'] },
  { slug: 'zebras', title: 'Zebras', match: ['zebra'] }
] satisfies StarpodConfig['collections'];
