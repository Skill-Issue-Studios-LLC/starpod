import type { APIRoute } from 'astro';

import { agentRoute, answer, body, methodNotAllowed, tokenSite } from '../../../../server/agent-http';
import { isProblem } from '../../../../lib/agent-api';
import { patchAgentSettings, SettingsPatchSchema, siteAnswer } from '../../../../server/agents';

export const prerender = false;

/** The site the token names: its settings, its preview, its claim link and what to do next. */
export const GET = agentRoute(async ({ request, url }) => {
  const show = await tokenSite(request);
  if (isProblem(show)) return answer(show);
  return answer(await siteAnswer(show, url.origin));
});

/** Changes some of the settings. Fields that would stop the site building are named back. */
export const PATCH = agentRoute(async ({ request, url }) => {
  const show = await tokenSite(request);
  if (isProblem(show)) return answer(show);
  const patch = await body(request, SettingsPatchSchema);
  if (isProblem(patch)) return answer(patch);
  return answer(await patchAgentSettings(show, patch, url.origin));
});

export const ALL: APIRoute = () => methodNotAllowed(['GET', 'PATCH']);
