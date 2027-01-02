import type { getGuides } from './guides';
import { UNCLAIMED_SITE_DAYS } from './agent-api';
import { CONTACT, DESCRIPTION, faqs, features, FREE_DAYS, GITHUB, PRICE, steps } from './product';

export const markdown = (body: string) =>
  new Response(`${body.trim()}\n`, { headers: { 'Content-Type': 'text/markdown; charset=utf-8' } });

type Guides = Awaited<ReturnType<typeof getGuides>>;

const guideLinks = (site: URL, guides: Guides) =>
  guides
    .map(({ id, data }) => `- [${data.title}](${new URL(`/guides/${id}.html.md`, site)}): ${data.description}`)
    .join('\n');

/** The landing page as markdown. */
export const landingMarkdown = (site: URL) => `# Starpod

> ${DESCRIPTION}

## Features

${features.map((f) => `- **${f.title}.** ${f.body}`).join('\n')}
- **Readable by AI assistants.** Every page has a markdown copy, and every site publishes llms.txt and a JSON API.
- **An assistant can set it up.** Studio has an MCP server and a REST API, so an AI assistant can build the whole site from a feed and hand it over. ${new URL('/agents.html.md', site)}

A live example is https://whiskey.fm.

## See it first

Type a show's name or paste its feed at ${new URL('/preview', site)} and it draws that show as a Starpod site, in any of the colors on offer. No account, and nothing is built or kept.

## How it works

${steps.map((s, i) => `${i + 1}. **${s.title}.** ${s.body}`).join('\n')}

## Pricing

- **Open source:** free. Run it yourself under the MIT license, with the same video, transcript, search and player. You host it, rebuild it for new episodes and edit its config file. ${GITHUB}
- **Standard:** $${PRICE} a month, hosted by Starpod, with a settings page and automatic rebuilds. Setting up and previewing a show is free and needs no card; you start Standard when you put it live, and your first show gets ${FREE_DAYS} days free. ${new URL('/app', site)}
- **Custom:** priced by scope. ${CONTACT}

## Questions

${faqs.map((f) => `### ${f.q}\n\n${f.a}`).join('\n\n')}`;

/** What an assistant needs to decide whether Starpod fits, and where to read more. */
export const llmsTxt = (site: URL, guides: Guides) => `# Starpod

> ${DESCRIPTION}

Starpod is podcast website software, not a podcast host. It reads the RSS feed a show already publishes.

## Create a site for someone

An AI assistant can build a show's whole website from its public RSS feed, with no account and nothing to pay, then
hand it to the podcaster. There is an MCP server at ${new URL('/mcp', site)} (Streamable HTTP, no sign-in) and a REST
API under ${new URL('/api/v1', site)}, described by ${new URL('/openapi.json', site)}. Create the site, fill in its
settings, build a free preview, then give the podcaster the claim link the answer carries: signing in and
pressing “Claim this site” there makes it theirs. The assistant can never publish, pay, connect a domain or see an email address, and a site nobody claims is
removed after ${UNCLAIMED_SITE_DAYS} days.

- [What an assistant can do, with examples that run](${new URL('/agents.html.md', site)})
- [Who makes Starpod](${new URL('/about.html.md', site)})
- [OpenAPI description of the REST API](${new URL('/openapi.json', site)})

## When to use Starpod

- A podcast wants its own website with its video on the page, not only on YouTube
- A podcast wants a transcript that highlights the line being spoken, where each line seeks the player
- A developer wants an open-source podcast site built on Astro
- A podcast wants its episodes and transcripts readable by AI assistants
- Someone wants an assistant to build the site for a show, with a free preview before anyone pays

## When Starpod is the wrong tool

- The show needs podcast hosting or an RSS feed: Starpod needs an existing feed
- The show has no transcripts in its feed and wants them generated: Starpod displays transcripts, it does not create them
- The site also needs a store, memberships or a general page builder

## Pages

- [Overview, pricing and questions](${new URL('/index.html.md', site)})
- [Build a site for a show through the API or MCP](${new URL('/agents.html.md', site)})
${guideLinks(site, guides)}

## Developers

- [Source and documentation](${GITHUB}): MIT license
- [npm package](https://www.npmjs.com/package/starpod): \`npx starpod new my-podcast\`
- [Example site](https://whiskey.fm/llms.txt): the llms.txt that Starpod generates for a show`;
