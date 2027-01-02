---
title: Starpod vs PodView
description: Starpod and PodView compared on price, video, transcripts, the player and license, with sources, as of December 2026.
published: 2026-12-22
order: 5
---

We make Starpod, so read this with that in mind. The facts about PodView come from its [pricing page](https://podview.com/pricing/), [help page](https://podview.com/help/) and [changelog](https://podview.com/changelog/), read on December 22, 2026. "Not documented" means that we didn't find it. It does not mean that PodView lacks it.

## The short answer

- **Choose Starpod** if you want a transcript that highlights the line being spoken, or if you want to own the code. Starpod is open source under the MIT license.
- **Choose PodView** if price matters most, if your feed has no transcripts and you want them written for you, or if your show lives on YouTube.

## The comparison

| Feature | Starpod | PodView |
| --- | --- | --- |
| Free plan | Free if you host it yourself. Hosted, a free preview and a 14-day trial, no free plan | Yes, on a podview.com address |
| Lowest monthly price with your own domain | $19 | $5.99, billed yearly at $71.88 |
| Video on the site | HLS from your feed | HLS from your feed, and YouTube |
| Build a site from a YouTube channel, without a feed | No | Yes |
| Transcript on the site | Yes, from your feed | Yes, from your feed |
| Creates transcripts for you | No | Yes, 8 a month on Creator ($9.99, billed yearly) and 25 on Producer ($19.99, billed yearly) |
| Click the transcript to seek | Yes | Yes |
| Highlights the line being spoken | Yes | Not documented |
| Player keeps playing across pages | Yes | Yes, on paid plans |
| Choice of media player | Starpod's own | PodView's own, or your podcast host's |
| llms.txt and markdown copies of pages | Yes | Yes, on paid plans |
| Open source | Yes, MIT | Not documented |

## Where Starpod is better

**The transcript follows along.** On a Starpod episode page, the line being spoken appears in large type next to the video or artwork and changes as the episode plays. Every line below it is a timestamp that starts the player there. PodView's transcripts are clickable too, but we didn't find a highlighted, follow-along transcript in its documentation. The [transcripts guide](/guides/podcast-website-with-transcripts) explains what a follow-along transcript needs from your feed.

**You can own it.** Starpod is an [Astro integration under the MIT license](https://github.com/Skill-Issue-Studios-LLC/starpod). You can run it on your own hosting for free, change any part of it, and keep running it if you stop paying us. We didn't find a self-hosted or open source version of PodView.

**Listeners pick up where they left off.** Both players can keep going as listeners move between pages (PodView's on paid plans, once you turn it on); on Starpod the video tucks into a corner. PodView's help page says "a full page reload still starts fresh." Starpod remembers how far a listener got in each episode, so after a reload or on a return visit, play picks up there.

## Where PodView is better

**It costs less.** PodView's Indie plan is $5.99 a month, billed yearly, with your own domain. Its free plan has no domain of your own. Starpod's hosted plan is $19 a month.

**It can write your transcripts.** If your podcast host doesn't publish transcripts, PodView's Creator and Producer plans transcribe episodes with AI. Starpod shows the transcripts your feed already has. A self-hosted Starpod site can also add a Markdown transcript file for any episode.

**You can keep your host's player.** Since August 17, 2026, PodView can show your podcast host's player instead of its own, read from your feed. Its own player is still the one with transcripts, chapters and playback that follows listeners between pages. Starpod always uses its own.

**It works from YouTube.** PodView can build a whole site from a YouTube channel, playlist or @handle, importing its videos into episode-style pages. Starpod plays video only from your feed.

## Sources

- PodView: [pricing](https://podview.com/pricing/), [help](https://podview.com/help/), [changelog](https://podview.com/changelog/)
- Starpod: [source code](https://github.com/Skill-Issue-Studios-LLC/starpod), [pricing](/#pricing), [example site](https://whiskey.fm)
- More tools: [podcast website builders compared](/guides/podcast-website-builders)

If something here is out of date, email [hello@starpod.studio](mailto:hello@starpod.studio) and we will fix it.
