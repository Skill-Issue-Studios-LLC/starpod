import type { StarpodConfig } from 'starpod/config';

import { ORIGINS } from './feed/episodes';

/** One page with every kind of section, and one under a folder. */
export const pages = [
  {
    path: 'sponsor',
    title: 'Sponsor the show',
    intro: 'Put your **brand** in front of people who [listen](/about).',
    photo: {
      src: `${ORIGINS.art}/episode-amber.jpg`,
      alt: 'Ada and Grace on a stage',
      caption: 'Live in another test',
      stat: { value: '2K', label: 'Seats, all of them made up' }
    },
    buttons: [
      { label: 'See the numbers', href: '#the-numbers' },
      { label: 'Talk to us', href: '/contact' }
    ],
    sections: [
      {
        type: 'packages',
        heading: 'Packages',
        items: [
          {
            name: 'Short read',
            price: '$100',
            period: 'per episode',
            includes: ['A host-read ad', 'A link in the show notes'],
            link: { label: 'Buy now', href: 'https://example.com/checkout/short' }
          },
          { name: 'Long read', price: '$200', includes: ['Two minutes, read by a host'] }
        ]
      },
      {
        type: 'stats',
        heading: 'The numbers',
        items: [{ value: '1,000', label: 'Listeners per episode', detail: 'On average, after 30 days' }]
      },
      {
        type: 'shares',
        heading: 'Where they listen',
        items: [
          { label: 'United States', percent: 52 },
          { label: 'Canada', percent: 5 }
        ]
      },
      {
        type: 'photos',
        heading: 'On the road',
        items: [
          { src: `${ORIGINS.art}/episode-large.jpg`, alt: 'A large test picture', caption: 'Live in a test' },
          {
            src: `${ORIGINS.art}/episode-teal.jpg`,
            alt: 'A teal test picture',
            stat: { value: 'Top 10%', label: 'Of made-up shows' }
          },
          { src: `${ORIGINS.art}/grace-host.jpg`, alt: 'Grace at the desk' }
        ]
      },
      {
        type: 'video',
        heading: 'How it went',
        intro: 'One sponsor’s **ninety days**.',
        title: 'The campaign reel',
        // Every browser the suite runs can play an MP3, which not all of them can an MP4.
        src: `${ORIGINS.media}/quiet-5min.mp3?reel`,
        poster: `${ORIGINS.art}/episode-large.jpg`,
        caption: 'Five quiet minutes'
      },
      {
        type: 'people',
        heading: 'Who reads the ads',
        items: [
          {
            name: 'Ada Example',
            photo: `${ORIGINS.art}/person-feed.jpg`,
            role: 'Host',
            facts: ['Reads every ad herself', 'Has used the product'],
            link: { label: 'Ada’s site', href: 'https://example.com/ada' }
          },
          { name: 'Grace Example', role: 'Also a host' }
        ]
      },
      {
        type: 'quotes',
        heading: 'Kind words',
        items: [
          { text: 'It sold out by lunch.', name: 'Acme', detail: 'A sponsor', href: 'https://example.com/acme' },
          {
            text: 'Never skipped the ad.',
            name: 'Casey Archer',
            detail: '@casey · Jan 5, 2026',
            img: 'casey-archer.jpg',
            counts: [
              { value: '1.6K', label: 'likes' },
              { value: '100K', label: 'views' }
            ]
          }
        ]
      },
      { type: 'sponsors', heading: 'Past sponsors' },
      {
        type: 'sponsors',
        heading: 'Friends of the show',
        items: [
          {
            name: 'Example Hosting',
            href: 'https://example.com/hosting',
            img: `${ORIGINS.art}/episode-plum.png`,
            text: 'Keeps the made-up servers running.'
          },
          { name: 'Example Mail', href: 'https://example.com/mail' }
        ]
      },
      {
        type: 'questions',
        heading: 'Questions',
        items: [{ question: 'Do you read the ads?', answer: 'Yes, **every one**.' }]
      },
      {
        type: 'text',
        heading: 'The fine print',
        body: 'Read the [terms](https://example.com/terms).\n\n<script>window.unsafe = true</script>\n\n[Not a link](javascript:alert(1))'
      },
      {
        type: 'buttons',
        items: [
          { label: 'Contact us', href: '/contact' },
          { label: 'Email us', href: 'mailto:ads@example.com' }
        ]
      }
    ]
  },
  { path: 'events/live', title: 'Live shows', sections: [{ type: 'text', body: 'None planned yet.' }] }
] satisfies StarpodConfig['pages'];
