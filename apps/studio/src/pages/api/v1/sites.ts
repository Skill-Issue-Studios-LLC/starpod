import type { APIRoute } from 'astro';

import { agentRoute, answer, body, methodNotAllowed } from '../../../server/agent-http';
import { isProblem } from '../../../lib/agent-api';
import { createAgentSite, CreateSiteSchema } from '../../../server/agents';

export const prerender = false;

/**
 * Creates a site for a show, for an agent with no account: 201 with the
 * site, or 200 with the shows to pick from when more than one answers to
 * what was named. Needs no token; the answer carries the one that reads and
 * edits the site from here on. An Idempotency-Key is required, so a retry
 * after a lost answer finds the same site instead of making a second one.
 */
export const POST = agentRoute(async ({ request, url }) => {
  const sent = await body(request, CreateSiteSchema);
  if (isProblem(sent)) return answer(sent);
  const made = await createAgentSite(
    { ...sent, idempotencyKey: request.headers.get('idempotency-key') ?? '' },
    request,
    url.origin
  );
  if (isProblem(made)) return answer(made);
  return answer(made, 'matches' in made ? 200 : 201);
});

export const ALL: APIRoute = () => methodNotAllowed(['POST']);
