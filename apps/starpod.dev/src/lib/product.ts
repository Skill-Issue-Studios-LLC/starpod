// What Starpod is and costs, read by the landing page, its structured data
// and llms.txt.

// Custom work is quoted by email; Standard signs up through /app.
export const CONTACT = 'hello@starpod.studio';
export const GITHUB = 'https://github.com/Skill-Issue-Studios-LLC/starpod';
export const PRICE = 19;

export const TITLE = 'Starpod: podcast websites with video and live transcripts';
export const DESCRIPTION = `Starpod turns your podcast feed into a fast, video-first website with a transcript that follows along, search and a player that keeps playing. Open source, or hosted for $${PRICE} a month.`;

/** Days Standard is free for an owner who has not had it before, from checkout, which asks for a card. */
export const FREE_DAYS = 14;

// Setting a show up and previewing it is free; Standard starts at going live.
export const PREVIEW_CTA = 'Preview your show free';
export const GO_LIVE = `${FREE_DAYS} days free when you go live, then $${PRICE}/mo`;

export const mail = (subject: string) => `mailto:${CONTACT}?subject=${encodeURIComponent(subject)}`;

/** Why Manage billing doesn’t open: Polar’s portal shows all of its customer’s billing. */
export const PAID_BY_ANOTHER_EMAIL =
  'This show’s subscription was paid for with a different email address. To manage it, use the link in the emails Polar sent there.';

/** What puts a site online whose plan may not go live: a paused plan resumes, it isn’t bought again. */
export const goesLive = (paused: boolean) => (paused ? 'when you resume Standard' : 'when you start Standard');

export const features = [
  {
    clip: 'watch',
    title: 'Watch or listen',
    body: 'If your feed carries video, every episode opens on a stage with the video playing. Listeners who would rather not watch switch to audio with one tap.'
  },
  {
    clip: 'transcript',
    title: 'A transcript that follows along',
    body: 'The line being spoken lights up as the episode plays, large enough to read from across the room.'
  },
  {
    clip: 'seek',
    title: 'Every line is a timestamp',
    body: 'Click anywhere in the transcript and the player jumps straight to that moment.'
  },
  {
    clip: 'quote',
    title: 'Quotes that link to the moment',
    body: 'Select what someone said to share it, with a link that opens the episode at those words.'
  },
  {
    clip: 'search',
    title: 'Search the whole back catalog',
    body: 'Press ⌘K on any page to find an episode, a guest or something someone said, then play it from that moment.'
  },
  {
    clip: 'people',
    title: 'A page for every guest',
    body: 'The hosts and guests in your feed each get a page with their episodes. When your transcripts name who is speaking, one tap plays their first words.'
  },
  {
    clip: 'follow',
    title: 'Playback that never stops',
    body: 'Listeners can keep browsing. The player comes with them and the video tucks into a corner.'
  },
  {
    clip: 'phone',
    title: 'Just as good on a phone',
    body: 'The same site, the same player, laid out for a thumb.'
  }
];

export const steps = [
  { title: 'Type your show’s name', body: 'Or paste its Apple Podcasts or RSS link. Starpod reads the feed you already publish, from any podcast host. Nothing moves.' },
  { title: 'Make it yours', body: 'Add your hosts, platform links and colors on your settings page.' },
  { title: 'Go live', body: 'Connect the domain you already own. New episodes show up on their own.' }
];

export const faqs = [
  {
    q: 'Do I have to switch podcast hosts?',
    a: 'No. Starpod reads the RSS feed you already publish, so your host, your downloads and your subscribers stay exactly where they are.'
  },
  {
    q: 'How do new episodes get onto my site?',
    a: 'On their own. Starpod checks your feed every hour and updates your site when a new episode appears.'
  },
  {
    q: 'My show is audio only. Is Starpod still for me?',
    a: 'Yes. Video is optional. Audio episodes get the same player and search, and a transcript that follows along when your feed includes one.'
  },
  {
    q: 'Where do transcripts come from?',
    a: 'From your feed. If your host publishes a transcript with each episode, Starpod shows it and highlights each line as it is spoken.'
  },
  {
    q: 'Can I use my own domain?',
    a: 'Yes. Your site starts at yourshow.starpod.studio, and you can connect a domain you already own whenever you like. You add a DNS record that shows it is yours, then the ones that point it at your site, and we set up HTTPS for you. You buy and renew the domain with your registrar, not through Starpod.'
  },
  {
    q: 'Can I try it before I pay?',
    a: `Yes. Sign in, find your show by name and set up your site beside a live preview, all for free and without a card. When you choose to put it live, your first show gets ${FREE_DAYS} days of Standard free. You add a card to start them, and it is charged $${PRICE} a month from when they end, unless you cancel first.`
  },
  {
    q: 'How does billing work?',
    a: `Standard is $${PRICE} a month for each show, after ${FREE_DAYS} free days for your first. It is charged by Polar, which also handles sales tax and VAT. Your card, receipts and canceling are all in the billing portal.`
  },
  {
    q: 'What happens if I cancel?',
    a: 'Your site stays up until the end of your free trial or the month you paid for, then goes offline. We keep your settings, so if you subscribe again it comes back as you left it.'
  },
  {
    q: 'Can my AI assistant set it up?',
    a: 'Yes. Starpod Studio has an MCP server and a REST API, so an assistant like Claude or ChatGPT can read your feed, build the site, fill in your hosts and links and show you a free preview, then hand you a link that makes it yours. It cannot publish, pay or connect a domain: you do that. See starpod.studio/agents for the exact setup.'
  },
  {
    q: 'Can I host Starpod myself?',
    a: 'Yes. Starpod is open source under the MIT license, so you can run it on your own hosting whenever you want.'
  },
  {
    q: 'How is custom work priced?',
    a: 'By scope. Tell us what you have in mind, from your brand’s colors and type to new pages or a layout of your own, and we will send you a quote.'
  }
];
