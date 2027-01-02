// What an AI assistant can do with Starpod Studio, written once and rendered
// twice: as the /agents page and as its markdown copy. Every number and field
// name comes from the code the API runs on, so the page cannot drift from it.
import {
  LOOKUPS_PER_CLIENT_PER_HOUR,
  PROBLEM_CODES,
  SETTINGS_FIELDS,
  SITES_PER_CLIENT_PER_DAY,
  SITES_PER_CLIENT_PER_HOUR,
  SITES_PER_CLIENT_PER_HOUR_WHEN_BUSY,
  SITES_WITHOUT_ACCOUNT_PER_HOUR,
  UNCLAIMED_SITE_DAYS,
  UNCLAIMED_SITES,
  UNCLAIMED_SITES_PER_CLIENT_WHEN_BUSY
} from './agent-api';
import { CONTACT, FREE_DAYS, GITHUB, PRICE } from './product';

export const AGENTS_TITLE = 'Starpod Studio API and MCP server for AI assistants';
export const AGENTS_DESCRIPTION =
  'Build a podcast website for someone from the RSS feed they already publish, with no account and nothing to pay, ' +
  'through the Starpod Studio REST API or its MCP server. Hand them a claim link and the site is theirs.';

type Block =
  | { kind: 'text'; text: string }
  | { kind: 'list'; items: string[] }
  | { kind: 'steps'; items: string[] }
  | { kind: 'code'; language: string; caption: string; code: string }
  | { kind: 'table'; columns: string[]; rows: string[][] };

export type Section = { id: string; heading: string; blocks: Block[] };

const text = (text: string): Block => ({ kind: 'text', text });
const list = (items: string[]): Block => ({ kind: 'list', items });
const steps = (items: string[]): Block => ({ kind: 'steps', items });
const code = (caption: string, language: string, code: string): Block => ({ kind: 'code', language, caption, code });

/** The whole page, for an origin (so the examples name the host they run against). */
export function agentsDoc(site: URL): Section[] {
  const origin = site.origin;
  return [
    {
      id: 'what',
      heading: 'What an assistant can do',
      blocks: [
        text(
          'Starpod Studio builds a podcast website from the RSS feed a show already publishes. An AI assistant can do ' +
            'the whole build on the podcaster’s behalf, with no account and nothing to pay, and then hand it over.'
        ),
        list([
          '**Find the show** by name, by a link to it, or by its feed address.',
          '**Create the site**, which answers with a site token, a claim link and the date the site expires.',
          '**Fill in the settings**: tagline, description, hosts and guests, sponsors, platform links, colors.',
          '**Build a free preview** and read it back until it is ready, so the podcaster can see the site before they decide.',
          '**Give the podcaster the claim link.** They sign in, press “Claim this site”, and it is theirs.'
        ]),
        text('What an assistant can never do:'),
        list([
          'Publish the site, pay for it, or connect a domain. Only the person who claims it can.',
          'See an email address, or anything else about the person who claims the site.',
          'Touch any site but the one its token names.'
        ]),
        text(
          `The site token is the agent’s only credential, and claiming or subscribing spends it: the moment the ` +
            'podcaster takes the site over, the agent’s access ends.'
        )
      ]
    },
    {
      id: 'mcp',
      heading: 'MCP server',
      blocks: [
        text(
          `The MCP server is at \`${origin}/mcp\`, over Streamable HTTP. It is stateless and needs no sign-in, so a ` +
            'client can add it with nothing but the URL. It answers both the current protocol revision and the 2025 ' +
            'handshake.'
        ),
        code('Claude Code', 'bash', `claude mcp add --transport http starpod ${origin}/mcp`),
        code(
          'Claude Code’s .mcp.json, to check into a project',
          'json',
          JSON.stringify({ mcpServers: { starpod: { type: 'http', url: `${origin}/mcp` } } }, null, 2)
        ),
        code(
          'OpenAI’s Responses API',
          'json',
          JSON.stringify(
            { type: 'mcp', server_label: 'starpod', server_url: `${origin}/mcp`, require_approval: 'never' },
            null,
            2
          )
        ),
        text(
          'To add it to ChatGPT itself, follow [OpenAI’s own instructions for a custom MCP ' +
            'server](https://developers.openai.com/api/docs/guides/custom-mcp-server): the steps, and who in a ' +
            'workspace may add one, are theirs to change. Any other client that takes a Streamable HTTP MCP server ' +
            `needs only the URL \`${origin}/mcp\`.`
        ),
        text('The server offers four tools. Each takes the site’s `token`, except the one that creates a site.'),
        {
          kind: 'table',
          columns: ['Tool', 'What it does'],
          rows: [
            ['`create_site`', 'Finds the show and creates the site. Answers with the token, the claim link and the expiry date.'],
            ['`get_site`', 'Reads the site: settings, preview state and URL, what is still to fill in, and the step to take next.'],
            ['`update_settings`', 'Changes some settings and leaves the rest.'],
            ['`rebuild_preview`', 'Builds the preview again from the settings as they stand.']
          ]
        }
      ]
    },
    {
      id: 'rest',
      heading: 'REST API',
      blocks: [
        text(
          `The same four things over plain HTTP. \`${origin}/openapi.json\` describes it, with every response type. ` +
            'The token goes in the `Authorization` header and never in a URL.'
        ),
        code(
          'Create a site. The Idempotency-Key must be a random UUID; sending the same one with the same body again ' +
            'within ten minutes answers with the site it already made, so a lost answer costs nothing. Anyone with the ' +
            'key and the body can do that, so make a new key for each site and keep it to yourself.',
          'bash',
          `key=$(uuidgen) # new for each site; use it again only to retry this one
curl -X POST ${origin}/api/v1/sites \\
  -H 'content-type: application/json' \\
  -H "idempotency-key: $key" \\
  -d '{"show": "https://example.com/feed.xml", "slug": "my-show"}'`
        ),
        text(
          'A `201` answers with the site. If the name matches more than one show, a `200` answers with `matches` ' +
            'instead: call again with the one you want, passing its `appleId` and its `feedUrl` as `show`.'
        ),
        text(
          'Keep the `token` from that answer: it is the only credential for the site, and nothing can hand it back ' +
            'to you later. Past the ten minutes, the same key is refused with `duplicate_request` and says nothing ' +
            'about the site it made. If you lost the answer, say so and create a site again with a new UUID. Leave ' +
            'out `slug` or ask for a different one: the first site keeps its address until it expires.'
        ),
        code(
          'Read the site, until its preview is ready',
          'bash',
          `curl ${origin}/api/v1/site -H 'authorization: Bearer <token>'`
        ),
        code(
          'Change some settings',
          'bash',
          `curl -X PATCH ${origin}/api/v1/site \\
  -H 'authorization: Bearer <token>' \\
  -H 'content-type: application/json' \\
  -d '{"blurb": "Five minutes of silence, weekly."}'`
        ),
        code('Build the preview again', 'bash', `curl -X POST ${origin}/api/v1/site/preview -H 'authorization: Bearer <token>'`),
        text(`The settings are ${SETTINGS_FIELDS.map((field) => `\`${field}\``).join(', ')}. ` +
          'Read the site first and send back the parts you changed. Every address must start with `http://` or ' +
          '`https://`. A site’s `problems` list what is still to fix before it can be published. A change that is ' +
          'refused saves nothing, and answers `invalid_settings` with each wrong field in `error.fields`.'),
        text('Every refusal is JSON with a code you can branch on:'),
        {
          kind: 'table',
          columns: ['Code', 'When'],
          rows: Object.entries(PROBLEM_CODES).map(([code, when]) => [`\`${code}\``, when])
        },
        text('A `429` carries `Retry-After`, in seconds.')
      ]
    },
    {
      id: 'limits',
      heading: 'Limits',
      blocks: [
        list([
          `**${SITES_PER_CLIENT_PER_HOUR} sites an hour and ${SITES_PER_CLIENT_PER_DAY} a day** from one network address.`,
          `**${LOOKUPS_PER_CLIENT_PER_HOUR} show lookups an hour** from one network address, counted before any feed is read.`,
          `**${SITES_WITHOUT_ACCOUNT_PER_HOUR} sites an hour** for every such caller together. Once half of them are used, an address that has made ${SITES_PER_CLIENT_PER_HOUR_WHEN_BUSY} in the hour waits.`,
          `**${UNCLAIMED_SITES} unclaimed sites** at once, for every such caller together. Once half of them are taken, an address with ${UNCLAIMED_SITES_PER_CLIENT_WHEN_BUSY} unclaimed waits.`,
          '**128 KB a request**, and 64 KB of settings a site.',
          `**${UNCLAIMED_SITE_DAYS} days.** A site nobody claims is removed, along with its address. The creation answer states the date.`,
          '**No search engines.** A preview is served with `x-robots-tag: noindex` until the podcaster puts the site live.'
        ]),
        text(
          'The limits are counted against a keyed hash of the network address the request came from; we store the ' +
            'hash, not the address. Everyone using the same hosted assistant may reach us from one address and so ' +
            'share its limit, which is why a `429` can arrive on your first call. Sites made this way are counted ' +
            'apart from what signed-in people may build, so one does not slow the other down.'
        ),
        text('Don’t create a site speculatively. Create one when somebody asks for a site for a show.')
      ]
    },
    {
      id: 'person',
      heading: 'What the person has to do',
      blocks: [
        steps([
          'Open the claim link, sign in with their email address, and press “Claim this site”. That makes the site theirs.',
          'Look it over on their settings page, and change anything the assistant got wrong.',
          `Start Standard, $${PRICE} a month after ${FREE_DAYS} free days for their first show, to put it live at \`yourshow.starpod.studio\`, and connect a domain they already own if they want one.`
        ]),
        text(
          'Until they do, nothing is published. Tell them plainly that an assistant made the site from their public ' +
            'feed, and that it goes away if they do nothing. The claim page says the same.'
        )
      ]
    },
    {
      id: 'self-host',
      heading: 'Or run it yourself',
      blocks: [
        text(
          `Starpod is open source under the MIT license (${GITHUB}). The scaffolder takes every answer as a flag, so ` +
            'an agent can run it without prompts:'
        ),
        code(
          'A whole site, no questions asked',
          'bash',
          `npx starpod new my-podcast \\
  --name "My Show" \\
  --rss https://example.com/feed.xml \\
  --adapter node \\
  --yes
cd my-podcast && pnpm install && pnpm dev`
        ),
        list([
          '`--adapter node` deploys to any Node host; `--adapter vercel` to Vercel.',
          '`--database` keeps guests and sponsors in a Turso database instead of a JSON file.',
          '`--yes` accepts the defaults for anything not given.'
        ]),
        text(
          'The site reads the feed when it is built, so a self-hosted site needs a rebuild for each new episode. ' +
            'Studio does that hourly.'
        )
      ]
    },
    {
      id: 'fit',
      heading: 'When Starpod fits, and when it doesn’t',
      blocks: [
        text('It fits a show that:'),
        list([
          'already publishes an RSS feed, from any podcast host',
          'wants its video on its own site, not only on YouTube',
          'has transcripts in its feed and wants them to follow along, each line seeking the player',
          'wants its episodes and transcripts readable by assistants: every page has a markdown copy and a JSON API'
        ]),
        text('Something else fits better when:'),
        list([
          'the show needs podcast hosting or a feed. Starpod is not a host and does not make feeds.',
          'the show has no transcripts and wants them written. Starpod shows the transcripts a feed carries; it does not create them.',
          'the video is only on YouTube. Starpod plays video from the feed.',
          'the site also needs a store, memberships, or a general page builder.'
        ]),
        text(`Something the API should do and doesn’t? Write to ${CONTACT}.`)
      ]
    }
  ];
}

/** The page as markdown, for `/agents.html.md` and for a client that asks for it. */
export const agentsMarkdown = (site: URL): string =>
  [
    `# ${AGENTS_TITLE}`,
    `> ${AGENTS_DESCRIPTION}`,
    ...agentsDoc(site).flatMap((section) => [`## ${section.heading}`, ...section.blocks.map(asMarkdown)])
  ].join('\n\n');

function asMarkdown(block: Block): string {
  switch (block.kind) {
    case 'text':
      return block.text;
    case 'list':
      return block.items.map((item) => `- ${item}`).join('\n');
    case 'steps':
      return block.items.map((item, index) => `${index + 1}. ${item}`).join('\n');
    case 'code':
      return `**${block.caption}**\n\n\`\`\`${block.language}\n${block.code}\n\`\`\``;
    case 'table':
      return [
        `| ${block.columns.join(' | ')} |`,
        `| ${block.columns.map(() => '---').join(' | ')} |`,
        ...block.rows.map((row) => `| ${row.join(' | ')} |`)
      ].join('\n');
  }
}

const escaped = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');

/**
 * The little markdown the blocks use, as HTML: code spans, links and bold.
 * Code spans are taken out first, so nothing inside one is read as markup.
 */
export function inlineHtml(value: string): string {
  return value
    .split('`')
    .map((part, index) =>
      index % 2 === 1
        ? `<code>${escaped(part)}</code>`
        : escaped(part)
            .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>')
            .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    )
    .join('');
}
