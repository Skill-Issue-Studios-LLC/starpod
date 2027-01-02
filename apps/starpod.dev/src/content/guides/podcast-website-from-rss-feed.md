---
title: How to make a podcast website from your RSS feed
description: Build a podcast website that updates itself from the RSS feed you already publish, what the feed needs for video and transcripts, and the hosted and self-hosted ways to do it with Starpod.
published: 2026-12-22
order: 0
---

Your podcast host already publishes an RSS feed with every episode's title, show notes, audio and artwork. A website built from that feed gets a page for each episode and adds new ones when you publish, without a second upload. You keep your host, your downloads and your subscribers where they are.

## 1. Find your feed URL

Your podcast host shows it in your show's settings, often under "RSS feed" or "distribution." It is the same URL you gave Apple Podcasts and Spotify.

## 2. Check what your feed carries

Open the feed URL in a browser and search the page for these tags:

| Search for | What it gives your site |
| --- | --- |
| `podcast:transcript` | A transcript on each episode page. A VTT, SRT or JSON transcript with timestamps lets the page highlight the line being spoken. |
| `podcast:alternateEnclosure` with a video or HLS type | Video next to the audio. An alternate enclosure can also be audio, so check its type. |
| `podcast:person` | The hosts and guests of each episode |

None of them is required. A feed with only audio still makes a full site. If a tag is missing, ask your podcast host whether it can add it. The guides on [transcripts](/guides/podcast-website-with-transcripts) and [video](/guides/video-podcast-website) go into each one.

## 3. Build the site

[Starpod](https://starpod.studio) builds a podcast website from the feed. The transcript highlights the line being spoken and every line seeks the player, video from the feed plays on the episode page, and the player keeps going as listeners move between pages. Starpod is open source under the MIT license, so there are two ways to run it.

**Hosted by Starpod, for $19 a month.**

1. [Sign in and paste your feed URL](/app). You can preview your site for free, and it goes live at `yourshow.starpod.studio` when you start the Standard plan, which is free for the first 14 days.
2. Add your hosts, platform links and colors on your settings page.
3. Connect a domain you already own. We set up HTTPS.

Starpod checks your feed every hour and updates your site when a new episode appears.

**On your own hosting, for free.** You need Node.js 22 and pnpm.

```bash
npx starpod new my-podcast
cd my-podcast
pnpm install
pnpm dev
```

The installer asks for your show's name, its feed, and whether you'll deploy to any Node host or to Vercel. The site reads your feed when it is built, so rebuild it when you publish. The [open source guide](/guides/open-source-podcast-website) covers hosting and changing how it looks.

## When something else fits better

- **Your video is only on YouTube.** Starpod plays video from your feed. Podpage and PodView can use YouTube video.
- **Your feed has no transcripts and you want them written for you.** Starpod shows the transcripts your feed has. PodView can generate them.
- **You don't have a feed yet.** Starpod is not a podcast host. Transistor and Buzzsprout host the podcast and also make a simple site.

The [comparison of podcast website builders](/guides/podcast-website-builders) has prices and sources for each, and there are side-by-side pages for [Starpod vs PodView](/guides/starpod-vs-podview) and [Starpod vs Podpage](/guides/starpod-vs-podpage).
