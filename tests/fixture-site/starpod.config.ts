import { castFile } from 'starpod/cast';
import { defineStarpodConfig } from 'starpod/config';

import { collections } from './episode-collections';
import { hosts, ORIGINS, show, sponsor } from './feed/episodes';

export default defineStarpodConfig({
  blurb: 'A made-up show for testing Starpod.',
  description: show.description,
  hosts: [
    {
      name: hosts.ada.name,
      bio: 'Hosts the fixture show.',
      img: 'ada-host.webp',
      github: 'https://github.com/example',
      twitter: 'https://x.com/example',
      website: 'https://example.com/ada'
    },
    {
      name: hosts.grace.name,
      bio: 'Also hosts the fixture show.',
      // A URL, as the hosted platform passes every photo.
      img: `${ORIGINS.art}/grace-host.jpg`,
      github: 'https://github.com/example',
      website: 'https://example.com/grace'
    }
  ],
  platforms: {
    apple: 'https://podcasts.apple.com/us/podcast/the-fixture-show/id0000000000',
    appleIdNumber: '0000000000',
    overcast: 'https://overcast.fm/itunes0000000000',
    pocketCasts: 'https://pca.st/fixture',
    spotify: 'https://open.spotify.com/show/fixture',
    youtube: 'https://www.youtube.com/@fixture'
  },
  // Never fetched: the build answers the fixture's URLs itself (feed/msw.mjs).
  rssFeed: `${ORIGINS.feed}/show.xml`,
  links: [{ label: 'Store', href: 'https://example.com/store', icon: 'store' }],
  collections,
  credit: true,
  cast: castFile('./cast.json'),
  sponsor: {
    id: sponsor.id,
    role: 'Fixture sponsor',
    photo: 'acme-photo.webp',
    cutout: 'acme-cutout.webp',
    blurb: 'Fixtures for every occasion.',
    action: 'See the fixtures',
    link: { label: 'Meet the show', href: '/about' }
  },
  head: [
    { tag: 'meta', attrs: { name: 'fixture-head', content: 'from the head option' } },
    { tag: 'script', content: "document.documentElement.dataset.fixtureHead = 'ran';" }
  ]
});
