---
title: Podcast websites with transcripts that follow along
description: What a follow-along podcast transcript is, what your feed needs to support one, and which podcast website tools highlight the line being spoken.
published: 2026-12-21
order: 2
---

A follow-along transcript highlights each line as it is spoken and lets the reader click a line to jump the player to it. It needs a transcript with timestamps. A plain text transcript can't do it.

## What your feed needs

Podcast hosts publish transcripts with the Podcasting 2.0 tag `<podcast:transcript>`:

```xml
<podcast:transcript url="https://example.com/episode-12.vtt" type="text/vtt" />
```

VTT and SRT files carry a time for every caption, and JSON transcripts carry a time for every segment. Any of the three works. To check your feed, open its URL in a browser and search the page for `podcast:transcript`.

## Three levels of transcript

1. **Text on the page.** Search engines and screen readers can read it. Most podcast website tools offer this.
2. **Clickable timestamps.** A reader can jump the player to a passage. PodView, Podpage, Beamly and Transistor document some form of this.
3. **Follow-along.** The current line is highlighted during playback. We found it on Starpod and on Buzzsprout's podcast sites, and the Eleventy Podcaster plugin has a tutorial for building it.

We checked those tools' own documentation and live customer sites in December 2026. Tools change, so check before you choose.

## How Starpod does it

[Starpod](https://starpod.studio) reads the transcript from your feed. The line being spoken appears in large type next to the video or artwork, and the full transcript is on the page below it. Clicking a timestamp starts the episode there. A switch gives more room to the video or to the words.

Try it on an [episode of Whiskey Web and Whatnot](https://whiskey.fm/openai-nerfed-your-tokens). Press play and watch the text.

Each episode also has a markdown copy that includes its transcript, so an AI assistant can quote the show and link to the episode.

## What Starpod does not do

Starpod shows transcripts. It does not create them, so your podcast host or a transcription tool has to. Site search covers episode titles, people and show notes, and it does not search inside transcripts.
