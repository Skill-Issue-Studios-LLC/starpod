---
title: How to put a video podcast on your own website
description: Three ways to show video episodes on a podcast website, what each one needs from your host, and how to check whether your feed already carries video.
published: 2026-12-21
order: 1
---

A video podcast can play on your own website in three ways: embed the YouTube player, upload the video files to a website builder, or play the video your podcast host already puts in your RSS feed. The third needs no second upload, and your site stays in step with your feed.

## The three options

| Option | What you do for each episode | Who controls the player |
| --- | --- | --- |
| YouTube embed | Upload to YouTube, then embed or match the video | YouTube |
| Upload to a website builder | Upload the video a second time | The website builder |
| Video from your RSS feed | Nothing after you publish to your host | Your website |

An embed is the least work if you already publish on YouTube. YouTube's player keeps its own branding and suggests other videos.

## Video from your RSS feed

The Podcasting 2.0 tag `<podcast:alternateEnclosure>` lets an episode list a video next to its audio file. When the video is an HLS stream, the player picks a quality that suits the viewer's connection.

```xml
<podcast:alternateEnclosure type="application/x-mpegURL">
  <podcast:source uri="https://example.com/episode-12.m3u8" />
</podcast:alternateEnclosure>
```

To check your own feed, open its URL in a browser and search the page for `alternateEnclosure`. If it isn't there, ask your podcast host whether it can publish video in your feed.

## What Starpod does with it

[Starpod](https://starpod.studio) builds a podcast website from your RSS feed. When an episode carries an `alternateEnclosure` with a video or HLS type:

- The episode page opens on the video, with a switch to audio for people who would rather listen.
- The transcript plays beside the video and highlights the line being spoken.
- The video moves to a small player when someone scrolls or opens another page, and it keeps playing.
- The page describes the video to search engines with `VideoObject` structured data.

You can see all of this on [whiskey.fm](https://whiskey.fm), a weekly show that runs on Starpod.

## When Starpod is the wrong choice

Starpod plays video from your feed. It does not host video, and it does not match episodes to YouTube videos. If your video exists only on YouTube, choose a builder that embeds it. The [comparison of podcast website builders](/guides/podcast-website-builders) lists some.
