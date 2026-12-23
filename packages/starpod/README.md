# Starpod

Turn a podcast RSS feed into a full website. Starpod is an
[Astro](https://astro.build) integration: install it, point it at your feed,
and it generates your whole site:

- episode pages that play the video in your feed, with a switch to audio
- a transcript that highlights the line being spoken, with timestamps that
  seek the player
- a player that keeps playing as people move between pages, with a sleep
  timer
- chapters, listed on the episode's page and marked on the player's timeline
- search across episodes, people and show notes
- markdown copies of every page, `llms.txt` and an OpenAPI-documented JSON
  API for AI assistants

The reference deployment is [whiskey.fm](https://whiskey.fm).

Upgrading a Starpod 2 site? See
[Upgrading from 2.x to 3.0](#upgrading-from-2x-to-30).

## New project

```bash
npx starpod new my-podcast
cd my-podcast
pnpm install
pnpm dev
```

The scaffolder asks for your show's name, RSS feed and host, and generates a
ready-to-deploy project. It deploys to any Node host by default; pass
`--adapter vercel` for Vercel (see Deploying). Pass `--database` to keep
guests and sponsors in a Turso database, through `@starpod/turso` (see
Guests and sponsors).

## Existing Astro project

```bash
pnpm add starpod @astrojs/preact preact @astrojs/node
pnpm add -D sharp
```

Create `starpod.config.ts` at your project root:

```ts
import { defineStarpodConfig } from 'starpod/config';

export default defineStarpodConfig({
  blurb: 'A one-line tagline for your show.',
  description: 'A few sentences about your show.',
  hosts: [
    {
      name: 'Your Name',
      bio: 'A short bio.',
      // Optional: a filename inside your site's src/img/people/, or a URL
      img: 'your-name.jpg'
    }
  ],
  platforms: {
    // Links for the platforms your show is on; unset ones are hidden.
    // apple, appleIdNumber, overcast, pocketCasts, spotify, youtube
  },
  rssFeed: 'https://example.com/feed.xml'
});
```

Then wire it up in `astro.config.mjs`, with an adapter for your host (see
Deploying):

```js
import node from '@astrojs/node';
import { defineConfig } from 'astro/config';
import starpod from 'starpod';

import starpodConfig from './starpod.config';

export default defineConfig({
  site: 'https://your-podcast.com',
  output: 'static',
  adapter: node({ mode: 'standalone' }),
  integrations: [starpod(starpodConfig)]
});
```

## Configuration

`starpod()` takes one config object, the show's details and the site's
options together. Keep it in `starpod.config.ts`, as above, or write it in
the call. Every field is documented in the
[`StarpodConfig` type](./src/utils/config.ts); `defineStarpodConfig` (and
`starpod()` itself) validates the whole object and lists every problem with
its field path.

The show:

- `blurb` — one-line tagline
- `description` — a few sentences about the show
- `hosts` — name, bio, optional photo, and social links per host. `img` is
  an `http(s)` URL or the filename of a `.jpeg`, `.jpg`, `.png` or `.webp`
  file in `src/img/people/`; leave it out for the default avatar
- `platforms` — links to Apple Podcasts, Spotify, Overcast, Pocket Casts,
  and YouTube
- `rssFeed` — the feed your episodes are read from at build time
- `links` (optional) — extra navigation links after About and Contact, e.g.
  `[{ label: 'Store', href: 'https://example.com/store', icon: 'store' }]`.
  `icon` is one of `external`, `heart`, `link`, `sponsor`, or `store`; it
  defaults to `external` for URLs and `link` for local pages.
- `funding` (optional) — the "Support the show" link that sits with the
  follow links and in `llms.txt`. It comes from your feed's
  `<podcast:funding>` tag, its text and its URL, with nothing to set up. Set
  `{ url: 'https://example.com/support', label: 'Become a member' }` to use
  another (without a `label` it reads "Support the show"), or `false` to
  hide it. Only `http(s)` URLs are linked.
- `newsletter` (optional) — an email signup on the About page. See
  [Newsletter](#newsletter).

The site's options, all optional, are described under
[Site options](#site-options): `cast`, `components`, `customCss` and
`head`. [`pages`](#custom-pages) adds pages of your own, and
[`collections`](#collections) groups episodes.

Starpod 2 took the site's options as a second argument to `starpod()`.
[Upgrading from 2.x to 3.0](#upgrading-from-2x-to-30) shows how to move
them.

## Video

Starpod is video-first with no setup. When an episode's feed item carries a
`<podcast:alternateEnclosure>` with a video or HLS type, its page leads with
the video and offers a Watch / Listen switch; the visitor's choice is
remembered. Episodes without video lead with their artwork and play the
audio enclosure. Playback continues across pages: the video floats into a
mini player when its stage scrolls away or the visitor navigates.

## Links to a moment

Any episode page opens at a time named in its link:

- `/<episode>?t=754` is ready to play from 12:34. `754`, `754s`, `12m34s`,
  `1h2m3s` and `12:34` all work.
- `/<episode>?t=754&end=790` is a clip. It plays to 13:10 and pauses, with a
  button to keep playing.
- `/<episode>?t=754&end=790#transcript` also opens the transcript with the
  lines said in that time highlighted.

Nothing plays until the visitor presses play, and the place they left the
episode at last time stays saved until then. The page's canonical link never
carries the time.

Visitors make these links from the Share button beside the play button, by
selecting words in the transcript, or from the link button on each
transcript line. A quote's times come from the transcript, so an episode
whose transcript has no timestamps offers no quotes.

## Trailers and seasons

Both come from the feed, with nothing to set:

- An item with `<itunes:episodeType>trailer</itunes:episodeType>` stays out of
  the episode list and gets no page. Until a visitor has played something, the
  home page offers the newest one as "Start with the trailer".
- When episodes carry more than one `<itunes:season>` number, the home page's
  episodes can be filtered by season, and `/#season=2` links to one.

## Newsletter

Give Starpod the address your provider's embed form posts to, and the About
page gets a signup form:

```ts
newsletter: {
  action: 'https://buttondown.com/api/emails/embed-subscribe/your-name',
  // Optional: what a subscriber gets, in a sentence.
  blurb: 'One email per episode, with the links we mentioned.'
}
```

The form posts straight to the provider in a new tab, so it works without
JavaScript, adds no script of theirs, and nothing is stored on your site. The
provider's own page says whether the signup worked, and asks for a captcha
or a confirmation if it needs one.

| Provider | Where to find `action` | Looks like |
|----------|------------------------|------------|
| Buttondown | Settings → Embedding, the HTML form | `https://buttondown.com/api/emails/embed-subscribe/<name>` |
| Kit | your form → Embed → HTML, the `<form>` tag's `action` | `https://app.kit.com/forms/<id>/subscriptions` |
| Mailchimp | the embedded form's code, the `<form>` tag's `action` | `https://<account>.list-manage.com/subscribe/post?u=…&id=…` |

The address of your public signup page, such as `https://buttondown.com/show`,
can't take a form. The config refuses it and says which address to paste.

For another provider whose form is a plain HTML post, add `emailField`, the
`name` its form gives the email input. A list that requires more than an email
address refuses the signup on the provider's page, so make its other fields
optional.

beehiiv isn't supported: its forms are a script or an iframe, and its API needs
a secret key on a server. Link to your beehiiv page with `links` instead.

## Site options

They go in the same object as the show's details:

```ts
import { castFile } from 'starpod/cast';

export default defineStarpodConfig({
  blurb: 'A one-line tagline for your show.',
  // …the rest of the show's details…
  // Where each episode's guests and sponsors come from (see Guests and
  // sponsors below): a JSON file, or tursoCast() from @starpod/turso.
  cast: castFile('./cast.json'),
  // Replace built-in components with your own.
  components: { Hosts: './src/components/MyHosts.astro' },
  // Stylesheets loaded after the built-in ones — set the theme's CSS
  // variables here (see Theming).
  customCss: ['./src/styles/theme.css'],
  // Extra tags for every page's <head> (see Head tags below).
  head: [{ tag: 'meta', attrs: { name: 'robots', content: 'noindex' } }]
});
```

For a different look, set the theme's variables (see Theming). For
different markup or behavior, override the component. Class names inside
the built-in components aren't part of the API and can change between
releases, so don't style against them.

Overridable components: `Breadcrumbs`, `EpisodeList`, `Hosts`,
`InfoCard`, `LargePlatforms`, `NotFoundContent`, `Platforms`, `ShowArtwork`.

### Head tags

`head` adds tags to every page's `<head>`, after the ones Starpod writes.
Use it for an analytics snippet, a verification tag, or to keep search
engines away while a site is unfinished. Each entry is a `tag` (`link`,
`meta`, `noscript`, `script` or `style`), its `attrs`, and its `content`:

```js
head: [
  { tag: 'meta', attrs: { name: 'robots', content: 'noindex' } },
  { tag: 'script', attrs: { src: 'https://example.com/analytics.js', defer: true } },
  { tag: 'script', content: "console.log('Hello from every page')" }
]
```

Starpod writes each page's title, description, canonical link, icons and
social cards itself, so `head` can't add a second one: `title` and `base`
aren't accepted, and neither is a `meta` for the description, viewport,
charset, theme color, `og:*` or `twitter:*`, or a `link` with `rel` of
`canonical`, `icon`, `apple-touch-icon`, `manifest` or `sitemap`. Each is
refused with the entry it came from. Anything else in `head` is written as
given, so keep each tag's attributes to one spelling. A script in `head` runs on the first page someone loads, not on
each page they move to: to run on every page, listen for Astro's
`astro:page-load` event.

### Overrides in the sidebar

`InfoCard` (the sidebar's links after Episodes), `Platforms` and `Hosts`
also render in the desktop sidebar, where the layout passes them an
optional `anchored` prop. An override can ignore it and render plain
content. The layout keeps everything the sidebar needs on its own
wrappers:

- the "Follow the show" label;
- the anchors that the collapsed sidebar's stacks and flyouts open from;
- making a group unfocusable while it's collapsed.

Without `anchored`, your markup simply lays out in place. When the sidebar
collapses:

- each group keeps to the icon column;
- its stack opens a flyout with your component rendered in full (that
  copy gets no `anchored` prop).

What `anchored` buys: the built-in components use it to make each link,
mark and face a piece on its own anchored slot (anchored-auto-layout's
`data-⚓️-*` attributes). The pieces then glide between the open and
icon sidebar, the follow marks gather into a deck, and the host faces
gather into a co-author stack. The nav links get a sliding highlight and
tooltips in the icon sidebar. See the built-in `Platforms.astro`,
`Hosts.astro` and `InfoCard.astro` for the markup this takes.

For an overriding `InfoCard`, give each link an icon `<svg>` and its label
in a `<span>`, as the built-in does. The icon sidebar then shows the icon
alone and names the link in a tooltip. A link with bare text keeps its
text, cut to the icon column, and is still named by the tooltip.

## Theming

Everything Starpod draws reads its values from CSS variables on `:root`:
the built-in stylesheets with `var(--accent)`, and the Tailwind utilities
too (`bg-accent` compiles to `background: var(--accent)`, `text-sm` to
`font-size: var(--text-sm)`). Set the variables in a stylesheet listed in
`customCss`, and both pick them up:

```css
/* src/styles/theme.css */
:root {
  --iris-500: oklch(62% 0.19 25);
  --iris-700: oklch(48% 0.17 25);
  --font-ui: 'Inter', ui-sans-serif, system-ui, sans-serif;
  --r-card: 12px;
}
```

The stylesheet loads after Starpod's, so a plain `:root` rule wins in both
the light and the dark scheme. To change one scheme only, wrap the rule in
`@media (prefers-color-scheme: dark)`, as Starpod's own `tokens.css` does.
A font you name in `--font-ui` needs its own `@font-face` or `@import` in
the same stylesheet.

### Color

Write colors in OKLCH, as the built-in palette does.

- **Accent scales:** `--iris-100` to `--iris-700` (the light scheme's
  accent) and `--aqua-100` to `--aqua-700` (the dark scheme's). Changing a
  scale re-colors that scheme's accents. The one exception is the dark
  scheme's `--accent-soft`, a deep tint of its own, so set it alongside the
  aqua scale.
- **Surfaces and text, set per scheme:** `--ground` (the page),
  `--surface`, `--raised`, `--line`, `--line-strong`, `--ink` (headings and
  primary text), `--text`, `--muted`, `--on-ink` (text on an `--ink`
  fill).
- **Accent roles:** `--accent`, `--accent-ink`, `--accent-soft`, the
  `--glow-a`/`--glow-b` gradient and `--on-glow` (text on it), and
  `--voice-0`/`--voice-1` (the two hosts' transcript colors).
- **Over video and artwork, the same in both schemes:** `--on-media`,
  `--on-media-ink`, `--media-shade`, `--media-glass`, `--media-ground`.
- **Effects:** `--hairline` (the edge drawn over images), and the
  `--shadow-soft` and `--shadow-float` shadows.

### Type

- **Fonts:** `--font-ui` (everything), `--font-display` (the large display
  titles, the UI font by default), and `--font-voice-0`/`--font-voice-1` (the two hosts'
  transcript lines).
- **Sizes:** `--text-3xs` (10px), `--text-2xs` (11px), `--text-xs` (12px),
  `--text-sm` (13px, most UI text), `--text-md` (14px), `--text-base` (15px),
  `--text-lg` (16px, body), `--text-xl` (17px), `--text-2xl` (18px) and
  `--text-3xl` (21px). These are Starpod's own steps, not Tailwind's
  defaults. The large display headings scale with the viewport and don't
  use a step.
- **Line heights:** `--leading-none` (1), `--leading-tight` (1.2),
  `--leading-snug` (1.3), `--leading-normal` (1.45), `--leading-relaxed`
  (1.75).
- **Weights:** `--font-weight-normal` (400) to `--font-weight-black` (900).
  They include `--font-weight-demibold` (650) and `--font-weight-heavy`
  (850).
- **Letter spacing:** `--tracking-tight` and `--tracking-snug`.

### Shape and motion

- **Radii:** `--radius` (chrome) and `--radius-frame` (the media frame).
  Components nest from `--r-thumb` (12px) to `--r-row`, `--r-tile`,
  `--r-tray` and `--r-card` (28px). Each inner radius is its container's
  radius minus the gap between them, so change them together.
- **Easing:** `--ease-out` and `--ease-spring`, and `--quick` for small
  color changes.

Layout measurements such as `--rail-w`, `--topbar-h` and `--gutter` are
also variables, but the layout's geometry depends on them, so they aren't
meant for theming.

## Custom pages

Write extra pages, such as a sponsor page, in the config with `pages`. Each
has a `path`, a `title`, an optional `intro` and `description`, and a list
of `sections`:

```ts
export default defineStarpodConfig({
  // …
  links: [{ label: 'Sponsor', href: '/sponsor', icon: 'sponsor' }],
  pages: [
    {
      path: 'sponsor',
      title: 'Sponsor the show',
      intro: 'Put your brand in front of people who **listen**.',
      sections: [
        {
          type: 'packages',
          heading: 'Packages',
          items: [
            {
              name: '30-second read',
              price: '$500',
              period: 'per episode',
              includes: ['Read by a host', 'Linked in the show notes'],
              link: { label: 'Buy now', href: 'https://buy.example.com/30' }
            }
          ]
        },
        { type: 'sponsors', heading: 'Who has sponsored us' }
      ]
    }
  ]
});
```

| Section     | Shows                                                                                               |
| ----------- | --------------------------------------------------------------------------------------------------- |
| `text`      | `body`, in markdown                                                                                 |
| `packages`  | `items` for sale: `name`, `price`, `includes`, and optionally `period` and a `link`, such as a Stripe or Polar payment link |
| `stats`     | `items` with a `value`, a `label` and an optional `detail`                                          |
| `shares`    | `items` with a `label` and a `percent`, as bars                                                     |
| `photos`    | `items` with a `src`, `alt`, and optional `caption` and `stat` (a `value` and a `label` set over the photo) |
| `video`     | one video: a `title`, a `src`, and optional `poster`, `captions` and `caption`                      |
| `people`    | a card for each of `items`: a `name`, and optional `photo`, `role`, `facts` (a short list) and `link` |
| `quotes`    | `items` with `text`, a `name`, and optional `detail`, `href`, `img` and `counts`                    |
| `questions` | `items` with a `question` and an `answer` in markdown                                               |
| `sponsors`  | everyone in your cast source who has sponsored an episode, or your own `items`: a `name`, an `href`, and optional `img` and `text` |
| `buttons`   | `items` with a `label` and an `href`; the first is solid                                            |

Every section can open with a `heading` and an `intro`. A `buttons` section
with neither sits close under the section before it. An `href` of `#` and a
heading's words joined by hyphens, such as `#past-sponsors`, goes to that
section.

The page itself can open with a `photo` beside its title, written like an
item of `photos`, and with `buttons` under its intro.

An image is a URL or the name of a file: in `src/img/pages/` for a photo or
a `poster`, in `src/img/people/` for a quote's `img`, and in
`src/img/sponsors/` for a sponsor's `img`.

A video's `src` is a URL, or the path of a file in your `public/` folder,
such as `/video/reel.mp4`. Use a format browsers play by themselves, such as
MP4. Starpod serves the file as it is, loads it only when a visitor presses
play, and pauses the episode while it plays. If anyone speaks in it, add
`captions`: the path of a WebVTT file in `public/`, such as `/video/reel.vtt`.

A quote's `counts` say how a social post did:

```ts
{
  type: 'quotes',
  items: [
    {
      text: 'The post, word for word.',
      name: 'Ada Example',
      detail: '@ada · Jan 5, 2026',
      href: 'https://social.example.com/ada/1',
      counts: [{ value: '1.6K', label: 'likes' }, { value: '100K', label: 'views' }]
    }
  ]
}
```

Markdown here is markdown only: raw HTML is dropped. Each page also gets a
markdown twin at `/<path>.html.md` and a line in `llms.txt`. A page isn't in
the navigation until you add it to `links`.

For anything these can't express, add a normal Astro page to your own
`src/pages/`, composed from the package's building blocks:

```astro
---
// src/pages/sponsor.astro
import Layout from 'starpod/layout';
---

<Layout title="Sponsor">
  <div class="relative z-10 px-8 lg:px-18">Your pitch here.</div>
</Layout>
```

Supported imports for custom pages: `starpod/layout`,
`starpod/components/AdPackageCard`, `starpod/components/PageHeader` (a
standalone page's display heading, with an optional lede in its slot), and
`starpod/rss` (feed data). Link custom pages from the nav via `links` in your
config.

## Collections

Group episodes, such as "Start here" or everything on one topic, with
`collections`. Each has a `slug`, a `title`, an optional `intro` (markdown)
and `description` (for search results), and its episodes:

```ts
export default defineStarpodConfig({
  // …
  collections: [
    {
      slug: 'start-here',
      title: 'Start here',
      intro: 'New to the show? Begin with these.',
      episodes: ['how-we-met', 'https://example.com/?p=1042']
    },
    { slug: 'react', title: 'React', match: ['react', 'next.js'] }
  ]
});
```

- `episodes` lists them by feed id (the feed's `guid`, or the audio URL when
  it has none) or by slug, in the order they play. An entry that names no
  episode is skipped, with a warning in the build.
- `match` picks every episode whose title contains one of its entries, newest
  first, so new episodes join by themselves. It finds the starts of words, in
  any case: `react` finds "React" and "Reactive" but not "overreact". An entry
  of several words needs all of them, in any order. It doesn't read show
  notes, which mention far more than an episode is about: add an episode whose
  title doesn't say it to `episodes`.

Use either, or both: the listed episodes come first. Each collection gets a
page at `/collections/<slug>` whose Play all button plays the first episode
and puts the rest at the front of Up next. `/collections` lists them all and
joins the navigation, and an episode's page names the collections it is in.
The pages have markdown twins and are in `llms.txt` and the sitemap. A
collection with no episodes isn't published, and a site with no collections
gets none of this.

## Transcripts

Drop `<episode-number>.md` files into `src/content/transcripts/` and add a
`src/content.config.ts`:

```ts
import { defineCollection } from 'astro:content';
import { transcriptsLoader } from 'starpod/content';

export const collections = {
  transcripts: defineCollection({ loader: transcriptsLoader() })
};
```

The transcript of a bonus episode, or of one without a number, is named by the
episode's slug, the last part of its URL (`<episode-slug>.md`). Any episode can
use its slug instead of its number.

`[HH:MM:SS]` timestamps become clickable and seek the player. Without a
file, Starpod falls back to the transcript referenced by the feed's
`<podcast:transcript>` tag. Write speakers as `[00:01:23] **Name:** text` and
the two most frequent speakers each get their own typeface in the live
transcript beside the player.

A listener who comes back to an episode three hours or more after stopping
partway sees "Where you left off" there: the last sentence or two they heard,
with "Pick up here" and "Start over". This stays on their device.

## Chapters

Each episode's chapters come from the first of these that has two or more:

1. the JSON file of the feed's `<podcast:chapters>` tag (chapters with
   `"toc": false` are left out)
2. Podlove Simple Chapters (`<psc:chapters>`) in the feed
3. a list of timestamps in the show notes

A list in the notes counts only when it is plainly a list of chapters: three
or more lines in a row that open with a timestamp, in order, starting in the
first five minutes and reaching the second half of the episode, each with a
title of up to 100 characters. Quotes with timestamps stay notes, and so does
a list when the feed gives no `<itunes:duration>`, or when two lists could be
the one. An episode with no chapters shows none, and a chapters file that
can't be fetched never fails a build.

The episode's page shows the chapters in their own section, and leaves the
same list out of the show notes there. They are also marked on the player's
timeline, given to the system's media controls where the browser supports it,
listed as key moments in the page's structured data, and served as
`/api/chapters/<episode>.json` in the Podcasting 2.0 format.

The player's sleep timer pauses after 15 to 60 minutes of listening (it waits
while the episode is paused), or at the end of the chapter or episode.

## Search

The search palette (⌘K) answers from three places:

- **Instantly**, as you type: episode titles, numbers, descriptions and
  people, matched in the browser.
- **In show notes**: up to five more episodes whose full show notes match,
  each with the matching snippet, listed below the instant results. These
  come from a [Pagefind](https://pagefind.app) index that `astro build`
  writes to `pagefind/` in the build output. It holds each episode's title,
  people and show notes, and never its transcript.
- **Said in episodes**: up to five moments from the transcripts, each with
  the line, who says it if the transcript names speakers, and the time.
  Choosing one opens the episode at `/<slug>?t=<seconds>`. All the words must
  be said in one line.

All three match a word you type where it starts a word: "ember" finds "Ember"
and "EmberConf", not "remember", and "12" finds episode 12 and 120 to 129.
Words split the way Pagefind splits them, so "next", "js" and "next.js" all
find "Next.js". Pagefind also stems words ("episodes" finds "episode"), so
the show-notes results can find a little more than the others.

For the transcripts, `astro build` writes `transcript-index/`: the words
said, and which eighths of which episodes say them, but no text. For 265
hour-long episodes it is 46 files, 0.7 MB (0.5 MB gzipped). A search loads
the manifest and the files that cover its words, then reads the lines from at
most eight episodes' `/api/cues/<slug>.json`, about 170 KB gzipped in all for
a typical search of that archive. It starts once typing pauses, and stops if
the query changes. When most episodes say a word, the palette lists none
of them and asks for another word. Only the eight likeliest episodes are
read, so it finds distinctive phrases well and often misses ordinary ones,
whose words many episodes say, but rarely in one line.

`astro dev` builds no index, so there the palette searches titles, numbers,
descriptions and people only. Run `astro build` and `astro preview` to try
show-notes and transcript search (the Vercel adapter has no preview: serve
`.vercel/output/static` with any static server instead). The home page's
episode filter searches instantly only.

## Embedding an episode

Anyone can put an episode, or one moment of it, on their own site. The Share
button beside the play button copies the code for the whole episode, and for
the time it is at:

```html
<iframe
  src="https://example.com/embed?episode=<episode-slug>&t=754&end=790"
  title="Episode title - Your show"
  width="100%"
  height="280"
  style="border: 0; border-radius: 12px; max-width: 800px"
  loading="lazy"
></iframe>
```

`t` and `end` are written as in [a link to a moment](#links-to-a-moment), and
both are optional. With `t` the player opens there and shows the words being
said, when the episode has a timed transcript. With `end` as well it is a
clip, which stops there. Without either, `height="160"` is enough. It fits any
width from 300px.

`/embed` is one static page for the whole site, and reads a small
`/api/embed/<episode-slug>.json`. It plays the audio only, loads it when Play
is pressed, and never reads or changes a listener's saved place on your site.
It wears your `customCss` variables, and leaves out your `head` tags. Search
engines are told not to index it. A page that sets `sandbox` on the frame
needs `allow-scripts allow-same-origin allow-popups`. If your host sends
`X-Frame-Options` or a `frame-ancestors` policy, exempt `/embed` from it.

## Guests and sponsors

Each episode's hosts, guests and sponsors come from a cast source, set with
`cast`. Without one, an episode shows the people its feed item's
`<podcast:person>` tags name, else the show's `hosts`, and no sponsors.
With one, an episode the cast leaves out still falls back the same way. A
name the feed gives that the cast knows, the same name or surely the same
person, is that person's record, so one person has one id and one photo
everywhere.

Two sources ship today:

- `castFile(path)`, built in, from `starpod/cast`: a JSON file in your
  project.
- `tursoCast()`, from [`@starpod/turso`](../turso/README.md): a Turso
  (libSQL) database, seeded with Drizzle.

Both give Starpod the same `Cast`: people, their appearances on episodes,
sponsors, and their sponsorships. An appearance or sponsorship names its
episode by the episode's feed id, its `<guid>` or else its audio URL, or
by its slug. Starpod tries feed ids first, so an episode keyed by feed id
keeps its people when it's retitled.

A sponsor's logo, its `img`, sits in a circle, so it must be square: an SVG,
or a PNG if the sponsor has no SVG. Give a filename inside
`src/img/sponsors/` or the logo's URL. The build fails on a logo in another
format, a local file that's missing or not square (an SVG by its `viewBox`),
or a URL that doesn't end in `.svg` or `.png`. To square a wide SVG without
redrawing it, widen its `viewBox` evenly on the short side.

A sponsor links to its `url` on every episode it sponsored. A sponsorship
may carry its own `url`, such as a per-episode tracking link, used on that
episode instead.

### People pages

Everyone the show says something about has a page at `/people/<id>`: their
photo, bio, links and episodes, and on each episode when a guest first
speaks, if its transcript has times and names them. `/people` lists them all,
and both have markdown twins. An episode's names link there.

- **Who has one.** Anyone on two or more episodes, or with a photo, link or
  bio. A guest known only by name on a single episode has none; their name
  links to the archive filtered to them.
- **Where it comes from.** The cast's `bio` and `url`, the feed tag's `img`
  and `href`, and for a host the config. `tursoCast()` has no column for a bio
  or link.
- **Who is who.** A person is their cast `id`, or for the feed's people their
  name as a slug, so an address changes only when the id does. Characters that
  don't belong in a URL are replaced, with a short hash added to keep two such
  ids apart. The feed can't tell two people of one name apart: give them ids
  in the cast. A name with two links in the feed gets a build warning, and its
  page shows neither.
- **Moving a guest from the feed to the cast.** Give them their name's slug as
  their cast `id` ("Jane Guest" is `jane-guest`), or the address of their page
  changes.
- **Two spellings.** A feed name that is close to a cast name ("Jen Lee" and
  "Jennifer Lee") counts as that person, with a build warning that names both.
  Their page takes no link from the feed's spelling, and when the two spellings
  have different links they are two people. To part them yourself, add the
  other person to the cast.

### Cast file

To keep guests and sponsors in a file, for example when another tool
generates them:

```ts
import { castFile } from 'starpod/cast';

export default defineStarpodConfig({
  // …
  cast: castFile('./cast.json')
});
```

The path is resolved from the project root when the site builds:

```json
{
  "people": [
    {
      "id": "ada",
      "name": "Ada Host",
      "img": "https://example.com/ada.jpg",
      "bio": "Ada hosts the show.",
      "url": "https://example.com/ada"
    }
  ],
  "appearances": [{ "episode": "episode-guid-42", "personId": "ada", "isHost": true }],
  "sponsors": [{ "id": "acme", "name": "Acme", "url": "https://acme.com", "img": null }],
  "sponsorships": [
    { "episode": "episode-guid-42", "sponsorId": "acme", "url": "https://acme.com/?ep=42" }
  ]
}
```

The schema is `CastSchema` in [`src/cast/index.ts`](./src/cast/index.ts);
a person's `bio` and `url` and a sponsorship's `url` are optional. A file
that's missing or doesn't match the schema fails the build.

### Turso database

```ts
import { tursoCast } from '@starpod/turso';

export default defineStarpodConfig({
  // …
  cast: tursoCast()
});
```

Install `@starpod/turso`, set `ASTRO_DB_REMOTE_URL` and
`ASTRO_DB_APP_TOKEN`, and seed the database with Drizzle; its
[README](../turso/README.md) has the schema, the seed and the upgrade notes.
When the URL isn't set, the build warns and episodes fall back to the feed's
people and the hosts. When it is set and the database can't be read in
three tries, the build fails, so an outage can't publish your site without its guests and
sponsors.

### Your own source

A cast source names the module that loads the cast, the way an Astro
adapter names its server entrypoint, since a function can't cross from
`astro.config.mjs` into the build but a module path and JSON options can:

```ts
import type { CastSource } from 'starpod/cast';

export function myCast(options: { show: string }): CastSource {
  return {
    name: 'my cast',
    entrypoint: new URL('./my-cast-loader.ts', import.meta.url),
    options
  };
}
```

The entrypoint's default export is a `CastLoader`, `(options, { root }) =>
Promise<Cast>`, run once per build. `root` is the project root's URL. A
string `entrypoint` is a package specifier, or a path from the project root
when it starts with `.`. Starpod checks the loader's result against
`CastSchema` and fails the build if it doesn't match. Whether an
unreachable store fails the build or gives an empty cast is up to the
source.

Each `episode` in the cast is tried as a feed id (the item's `<guid>`, else
its audio URL), then as a slug. A source whose keys are always slugs, like
`tursoCast()`, sets `keys: 'slug'`, so a feed id that happens to equal
another episode's slug can't claim that episode's guests and sponsors.

## Keeping old links

An episode's address is its title: "Edge Rendering, Part 2" is at
`/edge-rendering-part-2`. After a move from another host, or a new title, send
the old address on with Astro's own
[`redirects`](https://docs.astro.build/en/reference/configuration-reference/#redirects),
beside `integrations` in `astro.config.mjs`:

```js
redirects: {
  // Every episode, when the last part of its old address is the same.
  '/episodes/[episode]': '/[episode]',
  // One episode: a new title, or an old address with an id in it.
  '/old-title': '/new-title',
  '/1234567-edge-rendering-part-2': '/edge-rendering-part-2',
  // The feed, still at your podcast host.
  '/feed': 'https://feeds.example.com/your-show.xml'
}
```

The Node and Vercel adapters answer these with a permanent redirect (301). A
pattern has to use the same `[names]` on both sides, so an address with an
extra id needs a line of its own. This covers old addresses on your own domain;
a page on your host's domain (`your-show.example-host.com`) can only be sent on
from there.

## Environment variables

| Variable | Used for |
|----------|----------|
| `DISCORD_WEBHOOK` | Contact form submissions (posted to Discord) |
| `ASTRO_DB_REMOTE_URL` | Turso database URL (`tursoCast()` only) |
| `ASTRO_DB_APP_TOKEN` | Turso auth token (`tursoCast()` only) |

## Deploying

Pick a host the standard Astro way: set `adapter` in `astro.config.mjs`.
Starpod reads which adapter you chose and turns on the extras that host
supports. It never picks or wraps the adapter for you.

### Node (the default)

`npx starpod new` writes the [Node adapter](https://docs.astro.build/en/guides/integrations-guide/node/)
in standalone mode:

```js
import node from '@astrojs/node';

export default defineConfig({
  output: 'static',
  adapter: node({ mode: 'standalone' }),
  integrations: [starpod(starpodConfig)]
});
```

`pnpm build`, then `node dist/server/entry.mjs` (the scaffold's
`pnpm start`) serves the whole site on `PORT` (default 4321). That runs on
any Node host: Fly, Render, Railway, a Docker image, or a VPS. It listens on
`localhost` unless `HOST` says otherwise, so in a container set
`HOST=0.0.0.0` to reach it through a published port. Pages are prerendered;
the server handles the contact form, the agent-friendly 404s, and Astro's
`/_image` endpoint, which resizes the 404 page's images on request.

Images go through Astro's own image service (sharp), so episode artwork is
resized to real files under `dist/client/_astro/` at build time. A large back
catalog makes that the slowest part of a cold build. Astro keeps the
results in `node_modules/.astro/assets/` and reuses them on the next build,
so keep that directory between builds (in CI, cache it).

### Vercel

```js
import vercel from '@astrojs/vercel';

export default defineConfig({
  output: 'static',
  adapter: vercel({
    imageService: true,
    imagesConfig: {
      formats: ['image/avif'],
      remotePatterns: [{ protocol: 'https' }, { protocol: 'http' }],
      sizes: [160, 320, 480, 640, 960, 1280, 1920]
    },
    webAnalytics: { enabled: true }
  }),
  integrations: [starpod(starpodConfig)]
});
```

`npx starpod new --adapter vercel` writes this for you. Vercel adds what the
Node build can't:

- **Image CDN.** With `imageService: true`, artwork is resized on request by
  Vercel instead of at build time, so builds skip the image work.
- **Web Analytics**, through the adapter's `webAnalytics` option.
- **Speed Insights.** Starpod adds the script automatically under the Vercel
  adapter, and only there. Enable both in your Vercel project's dashboard.
- **Markdown negotiation.** Pages with markdown twins also answer
  `Accept: text/markdown` (per [acceptmarkdown.com](https://acceptmarkdown.com)):
  Starpod patches `.vercel/output/config.json` after the build.

### Markdown on other hosts

Every page with a markdown twin also has a `.html.md` URL, such as
`/about.html.md` or `/<episode-slug>.html.md`, on every host. Only the
`Accept: text/markdown` negotiation is Vercel-only: the Node adapter serves
prerendered pages as static files before any Astro code runs, so nothing can
choose markdown for them. `llms.txt` and `<link rel="alternate">` tags point
agents at the `.html.md` URLs.

### Netlify, Cloudflare and others

Starpod only needs an adapter that can serve a static Astro site with a few
on-demand routes, so [`@astrojs/netlify`](https://docs.astro.build/en/guides/integrations-guide/netlify/)
and [`@astrojs/cloudflare`](https://docs.astro.build/en/guides/integrations-guide/cloudflare/)
should work. Neither is tested yet.

## Testing your site

`starpod/src/*` exposes the package internals for unit tests (the scaffolded
`tsconfig.json` maps it for TypeScript; add the same mapping as a Vitest
alias). Note that `starpod/src/*` is internal API — it can change in any
release. The stable surface is `starpod`, `starpod/cast`, `starpod/config`,
`starpod/content`, `starpod/layout`,
`starpod/components/AdPackageCard`, `starpod/components/PageHeader`, and
`starpod/rss`.

## Upgrading from 2.x to 3.0

Starpod 3.0 moves every option into one config object, and it gets each
episode's guests and sponsors from a cast source, with the Turso database
in its own package, `@starpod/turso`. The feed, pages, transcripts,
component overrides and theme work as before. Do the steps that apply to
your site, then run `pnpm build`: Starpod checks the whole config and names
anything still in the 2.x shape.

### 1. Update Starpod

`pnpm update` stays within 2.x, so ask for 3.0:

```bash
pnpm add starpod@^3.0.0
```

This also fixes the range in sites that `npx starpod new` created before
3.0, which depend on `starpod: ^0.1.0`.

### 2. Move the options into the config object

`starpod()` takes one object now. Move what you passed as the second
argument into `starpod.config.ts`, next to the show's details. Before:

```js
// astro.config.mjs
integrations: [
  starpod(starpodConfig, {
    database: true,
    components: { Hosts: './src/components/MyHosts.astro' },
    customCss: ['./src/styles/theme.css']
  })
]
```

After:

```js
// astro.config.mjs
integrations: [starpod(starpodConfig)]
```

```ts
// starpod.config.ts
import { tursoCast } from '@starpod/turso';
import { defineStarpodConfig } from 'starpod/config';

export default defineStarpodConfig({
  // …the show's details, as before…
  cast: tursoCast(), // see step 3
  components: { Hosts: './src/components/MyHosts.astro' },
  customCss: ['./src/styles/theme.css']
});
```

`components` and `customCss` move unchanged. `database` and `cast` change
shape: steps 3 and 4 cover them. A second argument now fails the build with
a message that shows where its options go.

### 3. Database sites: install `@starpod/turso`

If you had `database: true` and no `cast` file, the Turso code now lives
in [`@starpod/turso`](../turso/README.md). (With both, 2.x used the cast
file: skip this step, delete `database: true`, and follow step 4.)

```bash
pnpm add @starpod/turso
```

In `starpod.config.ts`, replace `database: true` with `cast: tursoCast()`,
imported from `@starpod/turso`, as in step 2.

In `db/seed.ts`, import from the new package:

```diff
-import { createDb } from 'starpod/db';
+import { createDb } from '@starpod/turso/db';
 import {
   Episode,
   HostOrGuest,
   Person,
   Sponsor,
   SponsorForEpisode
-} from 'starpod/db/schema';
+} from '@starpod/turso/schema';
```

In `drizzle.config.ts`, point `schema` at it, and limit pushes to
Starpod's tables:

```diff
-  schema: './node_modules/starpod/src/db/schema.ts',
+  schema: './node_modules/@starpod/turso/src/schema.ts',
+  tablesFilter: ['Episode', 'Person', 'HostOrGuest', 'Sponsor', 'SponsorForEpisode'],
```

Without `tablesFilter`, `drizzle-kit push` compares the whole database
with Starpod's schema and offers to drop any other table in it.

The environment variables (`ASTRO_DB_REMOTE_URL`, `ASTRO_DB_APP_TOKEN`)
are unchanged. With `tablesFilter` in place, run `pnpm db:push` once and
read the changes it proposes before you accept them. For a database that
predates `SponsorForEpisode.url`, it should only add that column; decline
anything that drops a column your site still uses. Without the column, `tursoCast()` can't read the database,
so the build fails.
If your seed doesn't write `SponsorForEpisode.url` either, see
[Per-episode sponsor links](../turso/README.md#per-episode-sponsor-links).

### 4. Cast-file sites: use `castFile()`

If you had `cast: './cast.json'`, wrap the path:

```ts
import { castFile } from 'starpod/cast';

export default defineStarpodConfig({
  // …
  cast: castFile('./cast.json')
});
```

The file's format is unchanged. A sponsorship may now carry its own `url`,
used on that episode instead of the sponsor's (see [Cast file](#cast-file)),
so a `url` already on a sponsorship must be a string or `null`; the build
names any entry that isn't.

### 5. Drop the `fast-xml-parser` override

Starpod parses feeds with fast-xml-parser 5 and no longer needs version
4.5.4 pinned. Delete the override from your `package.json`, from both
places it can be, then run `pnpm install`:

```diff
   "pnpm": {
-    "overrides": {
-      "fast-xml-parser": "4.5.4"
-    },
     "onlyBuiltDependencies": ["@tailwindcss/oxide", "esbuild", "sharp"]
-  },
-  "overrides": {
-    "fast-xml-parser": "4.5.4"
   }
```

### 6. Optional: new in 3.0

- **Host photos.** A host's `img` can be a URL as well as a filename in
  `src/img/people/`, `.webp` files work, and `img` can be left out to show
  the default avatar.
- **Head tags.** `head` adds tags to every page's `<head>`, such as an
  analytics script or a verification `meta` (see [Head tags](#head-tags)).

### What else changed

- **Turso failures.** When `ASTRO_DB_REMOTE_URL` isn't set, the build warns
  and the site builds without its guests and sponsors. When it is set and
  the database can't be read, the build fails; `@starpod/turso` 1.0.0 warned
  then too.
- **Sponsor counts.** The number of episodes shown for each sponsor counts
  only episodes in the feed. With Turso it used to count every
  `SponsorForEpisode` row.
- **Unknown component names fail.** A `components` key that isn't one of
  the overridable components fails validation instead of being ignored.
- **Reserved head tags.** `head` refuses `title`, `base`, and any tag that
  would repeat one Starpod writes, such as the description `meta` or the
  canonical link.
- **Stricter host photos.** A host's `img` must be an `http(s)` URL or a
  bare filename ending in `.jpeg`, `.jpg`, `.png` or `.webp`, in lower
  case. 2.x accepted any filename and showed the avatar when it didn't
  match a photo; 3.0 fails validation, so rename a file such as `Ada.JPG`
  to `Ada.jpg`.

## License

MIT
