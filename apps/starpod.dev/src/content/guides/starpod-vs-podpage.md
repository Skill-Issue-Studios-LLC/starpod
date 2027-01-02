---
title: Starpod vs Podpage
description: Starpod and Podpage compared on price, video, transcripts, the player and license, with sources, as of December 2026.
published: 2026-12-22
order: 6
---

We make Starpod, so read this with that in mind. The facts about Podpage come from its [pricing page](https://www.podpage.com/pricing), [features page](https://www.podpage.com/features), [help center](https://www.podpage.com/support/episodes/clickable-timestamps-chapters-transcripts-1772750510/) and [post on HLS video](https://www.podpage.com/updates/hls-streaming/), read on December 22, 2026. "Not documented" means that we didn't find it. It does not mean that Podpage lacks it.

## The short answer

- **Choose Starpod** if you want a transcript that highlights the line being spoken (your feed needs a timed transcript), or if you want to own the code. Starpod is open source under the MIT license.
- **Choose Podpage** if your video is on YouTube, if you want to try a live site without a credit card, or if you want to keep your podcast host's own player.

## The comparison

| Feature | Starpod | Podpage |
| --- | --- | --- |
| Free option | Free if you host it yourself, and hosted: a free preview with no card, then a 14-day trial of the live site with one | 14-day trial, no credit card |
| Lowest monthly price with your own domain | $19 | $12 on Basic, billed yearly |
| Video on the site | HLS from your feed | HLS from your feed (plan not stated), and YouTube on Pro |
| Matches episodes to YouTube videos | No | Yes, on Pro |
| Transcript on the site | Yes, from your feed | Yes, on Pro, from your feed or pasted in |
| Click the transcript to seek | Yes, with timestamps in the transcript | Yes, on Pro, with timestamps and Podpage's own player |
| Highlights the line being spoken | Yes, with a timed transcript in the feed | Not documented |
| Player keeps playing across pages | Yes | Not documented |
| Choice of media player | Starpod's own | Podpage's own, your host's, Fusebox, or your own embed on any episode |
| llms.txt | Yes | Yes |
| Markdown copies of pages | Yes | Yes, for AI agents that ask for markdown |
| Open source | Yes, MIT | Not documented |

Podpage shows two prices for each plan. The lower one is the price billed yearly: Pro is $19 a month that way, or $228 a year.

## Where Starpod is better

**The transcript follows along.** When your feed supplies a timed transcript (VTT, SRT or JSON with timestamps), the line being spoken on a Starpod episode page appears in large type next to the video or artwork and changes as the episode plays. Every line below it is a timestamp that starts the player there. Podpage's transcripts have [clickable timestamps](https://www.podpage.com/support/episodes/clickable-timestamps-chapters-transcripts-1772750510/) too, on Pro and above, but we didn't find a highlighted, follow-along transcript in its documentation. The [transcripts guide](/guides/podcast-website-with-transcripts) explains what one needs from your feed.

**You can own it.** Starpod is an [Astro integration under the MIT license](https://github.com/Skill-Issue-Studios-LLC/starpod). You can run it on your own hosting for free, change any part of it, and keep running it if you stop paying us. We didn't find a self-hosted or open source version of Podpage.

**Playback doesn't stop.** Starpod's player keeps going as listeners move between pages, and the video tucks into a corner. We didn't find this in Podpage's documentation.

## Where Podpage is better

**It uses your YouTube video.** Podpage's Pro plan matches episodes to YouTube videos on its own. Starpod plays video only from your feed, so a show whose video is only on YouTube needs Podpage or another builder.

**You can try it without a card, and pay less for a simple site.** Every Podpage plan has a 14-day free trial with no credit card. Starpod's preview needs no card either, but its 14-day trial of the live site does. Basic, at $12 a month billed yearly, gives you your own domain. Transcripts and YouTube matching need Pro. We didn't find which plans show the HLS video that comes from your feed.

**You can keep your player.** Podpage lets you swap its player for your podcast host's or Fusebox, or paste your own player's embed code into any episode page. Transcript timestamps are clickable only with Podpage's own player. Starpod always uses its own. PodView has offered your host's player too since August 2026.

## Sources

- Podpage: [pricing](https://www.podpage.com/pricing), [features](https://www.podpage.com/features), [clickable timestamps](https://www.podpage.com/support/episodes/clickable-timestamps-chapters-transcripts-1772750510/), [transcripts](https://www.podpage.com/support/episodes/enhance-your-episode-pages-with-transcripts-1772750358/), [media players](https://www.podpage.com/support/episodes/podcast-media-player-support-1772750427/), [HLS video](https://www.podpage.com/updates/hls-streaming/)
- Starpod: [source code](https://github.com/Skill-Issue-Studios-LLC/starpod), [pricing](/#pricing), [example site](https://whiskey.fm)
- More tools: [podcast website builders compared](/guides/podcast-website-builders)

If something here is out of date, email [hello@starpod.studio](mailto:hello@starpod.studio) and we will fix it.
