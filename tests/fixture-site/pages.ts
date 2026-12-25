import type { StarpodConfig } from 'starpod/config';

import { ORIGINS } from './feed/episodes';

/** One page with every kind of section, and one under a folder. */
export const pages = [
  {
    path: 'sponsor',
    title: 'Sponsor the show',
    intro: 'Put your **brand** in front of people who [listen](/about).',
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
          { src: `${ORIGINS.art}/grace-host.jpg`, alt: 'Grace at the desk' }
        ]
      },
      {
        type: 'quotes',
        heading: 'Kind words',
        items: [{ text: 'It sold out by lunch.', name: 'Acme', detail: 'A sponsor', href: 'https://example.com/acme' }]
      },
      { type: 'sponsors', heading: 'Past sponsors' },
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
