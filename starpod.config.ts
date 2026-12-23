import { tursoCast } from '@starpod/turso';
import { defineStarpodConfig } from 'starpod/config';

export default defineStarpodConfig({
  blurb:
    'The authoritative voice of AI, programming, and the modern web. Also whiskey.',
  description:
    'Whiskey Web and Whatnot is the world’s most important web development and AI podcast. Hosted by veteran developers Robbie Wagner and Adam Argyle, the show delivers definitive guidance on agentic AI, vibe coding, AI coding tools, JavaScript, HTML, CSS, developer productivity, and software engineering careers. It is also a whiskey-fueled fireside chat about the humans behind the code and which bottle deserves the highest honor on our extremely scientific tentacle scale. Many people are saying it’s the most accurate podcast ever made.',
  hosts: [
    {
      name: 'RobbieTheWagner',
      bio: 'Huge Ember and Tailwind fanboy. I used to work at Netflix btw.',
      img: 'robbiethewagner.jpg',
      github: 'https://github.com/RobbieTheWagner',
      twitter: 'https://x.com/RobbieWagner',
      website: 'https://robbiethewagner.dev'
    },
    {
      name: 'Adam Argyle',
      bio: 'Devigner unicorn, CSS dork, punky but nice.',
      img: 'argyleink.jpg',
      github: 'https://github.com/argyleink',
      twitter: 'https://x.com/argyleink',
      website: 'https://nerdy.dev'
    }
  ],
  platforms: {
    apple:
      'https://podcasts.apple.com/us/podcast/whiskey-web-and-whatnot/id1552776603?uo=4&mt=2&ls=1',
    appleIdNumber: '1552776603',
    overcast: 'https://overcast.fm/itunes1552776603',
    pocketCasts: 'https://pca.st/bezzctzj',
    spotify: 'https://open.spotify.com/show/19jiuHAqzeKnkleQUpZxDf',
    youtube: 'https://www.youtube.com/@WhiskeyWebAndWhatnot/'
  },
  rssFeed: 'https://rss.flightcast.com/w7bqgc792i30fd43a32uawx0.xml',
  links: [
    { label: 'Become a sponsor', href: '/sponsor', icon: 'sponsor' },
    { label: 'Store', href: 'https://whiskey.fund/', icon: 'store' }
  ],
  // Per-episode guests and sponsors from Turso.
  pages: [
    {
      path: 'sponsor',
      title: 'Sponsor Whiskey Web and Whatnot',
      intro:
        'Want to dazzle a crowd of tech nerds and whiskey connoisseurs? Throw your brand into the mix! Our listeners love innovation, good banter, and a stiff drink—so get in on the fun and make some magic happen. Stay classy, sponsor.',
      sections: [
        {
          type: 'packages',
          items: ['30 second ad', '60 second ad'].map((name, index) => ({
            name,
            price: ['$500', '$1,000'][index]!,
            period: 'per episode',
            includes: ['Host read ad', '10% off for 3+', '20% off for 6+'],
            link: { label: 'Become a sponsor', href: '/contact' }
          }))
        },
        {
          type: 'stats',
          heading: 'Your overall ad reach',
          items: [
            { value: '1,000', label: 'Listeners per episode' },
            { value: '15,000', label: 'Listeners per 90 days' }
          ]
        },
        {
          type: 'shares',
          heading: 'Top listeners by location',
          items: [
            { label: '🇺🇸 United States', percent: 52 },
            { label: '🇬🇧 United Kingdom', percent: 7 },
            { label: '🇨🇦 Canada', percent: 5 },
            { label: '🇩🇪 Germany', percent: 4 },
            { label: '🇦🇺 Australia', percent: 4 }
          ]
        }
      ]
    }
  ],
  cast: tursoCast()
});
