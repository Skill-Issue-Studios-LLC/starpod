import type { APIRoute } from 'astro';

import { agentRoute, answer, methodNotAllowed, tokenSite } from '../../../../server/agent-http';
import { isProblem } from '../../../../lib/agent-api';
import { rebuildAgentPreview } from '../../../../server/agents';

export const prerender = false;

/**
 * Builds the site's preview from its settings as they stand. The answer says
 * the preview is building; read the site again until it is ready.
 */
export const POST = agentRoute(async ({ request, url }) => {
  const show = await tokenSite(request);
  if (isProblem(show)) return answer(show);
  return answer(await rebuildAgentPreview(show, url.origin), 202);
});

export const ALL: APIRoute = () => methodNotAllowed(['POST']);
