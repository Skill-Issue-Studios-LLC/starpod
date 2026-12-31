// Starpod Studio as an MCP server, over the same functions as /api/v1
// (agents.ts). Streamable HTTP and stateless: the official SDK's
// createMcpHandler builds a fresh server for each request and answers with a
// web-standard Response, which is what an Astro endpoint hands back. It
// serves both the 2026-07-28 revision and the 2025-era handshake, so a
// client of either speaks to it.
//
// Every tool takes the site's token as an argument, since a stateless
// request carries no session to keep it in. Text a feed's author wrote comes
// back in the answer's own fields, never folded into prose.
import { createMcpHandler, McpServer, type McpHttpHandler } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';

import { isProblem, SETTINGS_FIELDS, type AgentProblem } from '../lib/agent-api';
import {
  agentSiteFor,
  createAgentSite,
  CreateSiteSchema,
  patchAgentSettings,
  rebuildAgentPreview,
  SettingsPatchSchema,
  siteAnswer
} from './agents';
import { unavailable } from './agent-http';
import * as v from 'valibot';

const NAME = 'starpod-studio';
const VERSION = '1';

const token = z
  .string()
  .min(1)
  .describe("The site's `token`, as create_site answered with it. It reads and edits that one site, and nothing else.");

const siteShape = {
  title: z.string().describe("The show's title, as its RSS feed gives it."),
  address: z.object({ slug: z.string(), url: z.string() }).describe('Where the site will live once it is claimed and live.'),
  settings: z.record(z.string(), z.unknown()).describe(`The site's settings as they stand: ${SETTINGS_FIELDS.join(', ')}.`),
  preview: z
    .object({ state: z.enum(['none', 'building', 'ready', 'error']), url: z.string().optional(), message: z.string().optional() })
    .describe('The free preview of the site. A ready one has a URL anyone with the link can open.'),
  token: z.string().describe('The credential for this one site: pass it as `token` to the other tools.'),
  claimUrl: z.string().describe('Give this to the podcaster. Signing in and pressing “Claim this site” there makes the site theirs and ends your access.'),
  expiresAt: z.string().describe('When the site is removed unless it is claimed.'),
  problems: z
    .array(z.object({ field: z.string(), message: z.string() }))
    .describe('Settings that would stop the site being published, by field.'),
  next: z.string().describe('The one step to take next.')
};

const matchShape = {
  matches: z
    .array(
      z.object({
        appleId: z.string(),
        title: z.string(),
        author: z.string().optional(),
        artwork: z.string().optional(),
        feedUrl: z.string()
      })
    )
    .describe("Shows that answer to that name, as Apple Podcasts lists them. Pass one's appleId and feedUrl back.")
};

/** A tool's answer: the data as structuredContent, and the same JSON as text. */
const result = (structured: object) => ({
  content: [{ type: 'text' as const, text: JSON.stringify(structured) }],
  structuredContent: structured
});

/** A refusal the model can act on: why, and what to do about it. */
const failed = ({ code, message, retryAfterSeconds, fields }: AgentProblem) => ({
  isError: true,
  content: [
    {
      type: 'text' as const,
      text: JSON.stringify({ error: { code, message, ...(retryAfterSeconds && { retryAfterSeconds }) }, ...(fields && { fields }) })
    }
  ]
});

/** A tool whose failures are answered as its refusals are. The SDK would send the model the error's own words, a query and its values included. */
const guarded =
  <A extends unknown[], R>(run: (...args: A) => Promise<R>) =>
  (...args: A): Promise<R | ReturnType<typeof failed>> =>
    run(...args).catch((error: unknown) => failed(unavailable(error)));

/** The site a token names, or the refusal to answer with. */
async function sited(value: string) {
  const show = await agentSiteFor(value);
  return isProblem(show) ? { failed: failed(show) } : { show };
}

function build(origin: string): McpServer {
  const server = new McpServer({ name: NAME, version: VERSION });

  server.registerTool(
    'create_site',
    {
      title: 'Create a podcast website',
      description:
        'Builds a whole podcast website for a show from the RSS feed it already publishes, with no account and nothing to pay. ' +
        'Answers with a site token, a free preview that builds in about a minute, and a claim link to give the podcaster: ' +
        'signing in and pressing “Claim this site” there makes the site theirs. If the name matches more than one show, it answers with `matches` instead; ' +
        'call it again with the chosen `appleId` and its `feedUrl` as `show`. An unclaimed site is removed after two weeks.',
      inputSchema: z.object({
        show: z.string().min(1).describe("The show's name, a link to it, or its RSS feed address."),
        appleId: z.string().regex(/^\d{1,20}$/).optional().describe("Apple Podcasts' number for the show, from `matches`."),
        slug: z
          .string()
          .optional()
          .describe('The address to ask for, as in `<slug>.starpod.studio`. One is suggested from the title.'),
        idempotencyKey: z
          .string()
          .describe(
            'A random UUID of your own for this creation, as crypto.randomUUID() gives you. Sending the same one with the same arguments again within ten minutes answers with the site it already made, so a lost answer costs nothing. After that it is refused and you start again with a new UUID.'
          )
      }),
      outputSchema: z.union([z.object(siteShape), z.object(matchShape)]),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: true }
    },
    guarded(async ({ show, appleId, slug, idempotencyKey }, ctx) => {
      const sent = v.safeParse(CreateSiteSchema, { show, ...(appleId && { appleId }), ...(slug !== undefined && { slug }) });
      if (!sent.success) {
        return failed({ code: 'bad_request', status: 400, message: v.summarize(sent.issues) });
      }
      const made = await createAgentSite({ ...sent.output, idempotencyKey }, requestOf(ctx, origin), origin);
      return isProblem(made) ? failed(made) : result(made);
    })
  );

  server.registerTool(
    'get_site',
    {
      title: 'Read a podcast website',
      description:
        'Reads one site: its settings, whether its preview is ready and where, the claim link, anything still to fill in, ' +
        'and the step to take next. Poll this after creating a site or rebuilding its preview.',
      inputSchema: z.object({ token }),
      outputSchema: z.object(siteShape),
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false }
    },
    guarded(async ({ token: sent }) => {
      const found = await sited(sent);
      return found.failed ?? result(await siteAnswer(found.show, origin));
    })
  );

  server.registerTool(
    'update_settings',
    {
      title: "Change a podcast website's settings",
      description:
        `Changes some of a site's settings and leaves the rest. The settings are ${SETTINGS_FIELDS.join(', ')}; ` +
        'read the site first and send back the parts you changed. Every address must start with http:// or https://. ' +
        'Settings that would stop the site being published come back in `problems` and in the refusal, named by field. ' +
        'Rebuild the preview afterward to see them.',
      inputSchema: z.object({
        token,
        settings: z.record(z.string(), z.unknown()).describe('The settings to change, by name.')
      }),
      outputSchema: z.object(siteShape),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false }
    },
    guarded(async ({ token: sent, settings }) => {
      const found = await sited(sent);
      if (found.failed) return found.failed;
      const patch = v.safeParse(SettingsPatchSchema, settings);
      if (!patch.success) {
        return failed({ code: 'invalid_settings', status: 422, message: v.summarize(patch.issues) });
      }
      const saved = await patchAgentSettings(found.show, patch.output, origin);
      return isProblem(saved) ? failed(saved) : result(saved);
    })
  );

  server.registerTool(
    'rebuild_preview',
    {
      title: "Rebuild a podcast website's preview",
      description:
        'Builds the site again from its settings as they stand, so the preview shows the latest edits. It takes about a ' +
        'minute; read the site until the preview is ready.',
      inputSchema: z.object({ token }),
      outputSchema: z.object(siteShape),
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false }
    },
    guarded(async ({ token: sent }) => {
      const found = await sited(sent);
      if (found.failed) return found.failed;
      const built = await rebuildAgentPreview(found.show, origin);
      return isProblem(built) ? failed(built) : result(built);
    })
  );

  return server;
}

/**
 * The HTTP request the handler is serving, for the client address a creation
 * is counted against. Without one, a request to `origin` stands in, and every
 * caller shares one bucket.
 */
const requestOf = (ctx: { http?: { req?: Request } } | undefined, origin: string) =>
  ctx?.http?.req ?? new Request(origin);

// One handler per origin: it is stateless, so the same one serves every
// request, and the SDK builds a fresh server inside it for each.
const handlers = new Map<string, McpHttpHandler>();

export function mcpHandler(origin: string): McpHttpHandler {
  const held = handlers.get(origin);
  if (held) return held;
  const handler = createMcpHandler(() => build(origin), {
    // Nothing a tool does reports progress, so one JSON body is the whole answer.
    responseMode: 'json',
    onerror: (error) => console.error('[mcp]', error)
  });
  handlers.set(origin, handler);
  return handler;
}
