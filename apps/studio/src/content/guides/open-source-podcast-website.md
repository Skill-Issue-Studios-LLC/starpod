---
title: How to build an open source podcast website with Astro
description: Generate a self-hosted podcast website from an RSS feed with Starpod, an MIT-licensed Astro integration with video, follow-along transcripts and search.
published: 2026-12-21
order: 4
---

Starpod is an open source [Astro](https://astro.build) integration that builds a podcast website from an RSS feed. You need Node.js 22, pnpm and the URL of your feed.

## Create a site

```bash
npx starpod new my-podcast
cd my-podcast
pnpm install
pnpm dev
```

The installer asks for your show's name, its feed, and whether you'll deploy to any Node host or to Vercel, then writes a project you can open at `http://localhost:4321`.

## What you get

- An episode page for every item in your feed, with show notes, people and a transcript.
- Video from `<podcast:alternateEnclosure>`, with a switch to audio.
- A transcript that highlights the line being spoken, from `<podcast:transcript>` or your own markdown files.
- A player that keeps playing as people move between pages.
- Search over episode titles, people and show notes.
- `llms.txt`, a markdown copy of every page, and a JSON API with an OpenAPI description.

## Host it

Episodes are read from your feed when the site is built, so rebuild the site when you publish. A new project runs on any Node.js host. For Vercel, create it with `--adapter vercel`.

## Change how it looks

Colors and type are CSS variables that you set in one stylesheet. You can also replace built-in components, such as the host list or the platform links, with your own Astro components, and add pages like any Astro site.

The [README](https://github.com/Skill-Issue-Studios-LLC/starpod/tree/main/packages/starpod) documents every option.

## When something else fits better

Starpod reads a feed and does not host audio. If you want to self-host the podcast too, look at [Castopod](https://castopod.org), an open source podcast host. If you would rather not run a site at all, [we can host Starpod for you](/#pricing).
