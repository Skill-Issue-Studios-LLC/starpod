---
title: How to make a podcast website with an AI assistant
description: Have Claude or ChatGPT build your podcast website from your RSS feed, what it can and cannot do for you, and how to add the Starpod Studio MCP server to your assistant, as of December 2026.
published: 2026-12-29
order: 7
---

If you can give an AI assistant your show's RSS feed, it can build your website: read the feed, create the site, fill in your hosts and platform links, and show you a free preview. Then it hands you a link that makes the site yours: open it, sign in, and claim it. Nothing is published until you say so.

This guide covers doing that with [Starpod](https://starpod.studio), which has an MCP server and a REST API for exactly this. The last section covers what to do if your assistant has no connection to any website builder.

## What the assistant can do, and what it cannot

An assistant working through Starpod Studio can:

- find your show by name, by a link to it, or by its feed address
- create the site and build a free preview you can open in a browser
- fill in your tagline, description, hosts and guests, sponsors, platform links and colors
- give you a claim link that lets you sign in and make the site yours

It cannot publish the site, pay for it, connect a domain, or see your email address. Those need you, signed in. That is deliberate: a credential that could put a site live or charge a card is not one to hand an assistant. A site nobody claims is removed after 14 days, along with its address.

## 1. Connect your assistant

Starpod Studio runs an MCP server at `https://starpod.studio/mcp`. MCP, the Model Context Protocol, is the standard way an assistant talks to an outside tool. The server needs no account and no API key, so connecting it is one line.

**Claude Code.** Anthropic's documentation gives the command for a remote HTTP server:

```bash
claude mcp add --transport http starpod https://starpod.studio/mcp
```

**The OpenAI Responses API.** Add it as a tool on the call:

```json
{
  "type": "mcp",
  "server_label": "starpod",
  "server_url": "https://starpod.studio/mcp",
  "require_approval": "never"
}
```

**ChatGPT, Claude's apps and other clients.** Each has its own place to add a custom MCP connector, and the steps change often enough that we won't repeat them here: follow your client's own instructions, linked in the sources below, and give it the URL `https://starpod.studio/mcp`. Some clients only let a workspace owner add one.

## 2. Ask for the site

Once the server is connected, tell the assistant what you want. Something like:

> Build a website for my podcast. The feed is https://example.com/feed.xml. Use my show's description for the tagline, add my Apple Podcasts and Spotify links, and show me the preview when it is ready.

The assistant will create the site, fill it in, start the preview and come back with a link to look at. Ask it to change anything: the wording, the colors, who is listed as a host. Changing a setting does not rebuild the site, so ask it to build the preview again when you want to see the changes.

## 3. Claim it

When you like what you see, the assistant gives you a claim link. Open it, sign in with your email address, and press **Claim this site**. Now it is yours. From there you have a settings page of your own, and the assistant's access is over: claiming the site spends the only credential it had.

To put the site live at `yourshow.starpod.studio`, start Standard, $19 a month after a 14-day free trial. Connect a domain you already own whenever you like. Until you do, nothing is published and search engines are told not to index the preview.

## If your assistant has no connection

Without MCP, an assistant can still call the REST API with `curl`, which does the same four things: create a site, read it, change its settings, build the preview again. [The API page](/agents) has every call written out, and [the OpenAPI description](https://starpod.studio/openapi.json) describes the responses.

Or have the assistant run Starpod on your own hosting. It is open source under the MIT license, and the scaffolder takes every answer as a flag, so there is nothing to type at a prompt:

```bash
npx starpod new my-podcast \
  --name "My Show" \
  --rss https://example.com/feed.xml \
  --adapter node \
  --yes
```

A self-hosted site reads your feed when it is built, so it needs a rebuild for each new episode. The hosted plan does that hourly. The [open source guide](/guides/open-source-podcast-website) covers hosting it.

## When something else fits better

- **You don't have an RSS feed yet.** Starpod is not a podcast host and does not make feeds. Host the show first, with Transistor or Buzzsprout or anyone else, then come back with the feed.
- **Your video is only on YouTube.** Starpod plays the video your feed carries. Podpage and PodView can use YouTube video.
- **Your feed has no transcripts and you want them written.** Starpod shows the transcripts a feed carries; it does not create them. PodView can generate them.
- **You want to build the pages by hand.** An assistant filling in a template is the opposite of a page builder. Beamly has drag and drop.

## Sources

- Anthropic: [adding an MCP server to Claude Code](https://code.claude.com/docs/en/mcp)
- OpenAI: [MCP servers in the API](https://developers.openai.com/api/docs/mcp), [adding a custom MCP server](https://developers.openai.com/api/docs/guides/custom-mcp-server)
- Model Context Protocol: [the specification](https://modelcontextprotocol.io/specification)
- Starpod: [the API and MCP server](/agents), [the OpenAPI description](https://starpod.studio/openapi.json), [source code](https://github.com/Skill-Issue-Studios-LLC/starpod)
- More tools: [podcast website builders compared](/guides/podcast-website-builders)

If something here is out of date, email [hello@starpod.studio](mailto:hello@starpod.studio) and we will fix it.
