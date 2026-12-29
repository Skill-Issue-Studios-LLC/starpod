// What every /api/v1 route does at its edge: read the bearer token, parse
// the body, and turn an answer or an AgentProblem into a response. Cookies
// are never read here, so a signed-in visitor's session grants nothing: the
// token in the Authorization header is the only credential.
import * as v from 'valibot';

import { isProblem, type AgentProblem } from '../lib/agent-api';
import { agentSiteFor } from './agents';
import type { Show } from './model';

/** The token in `Authorization: Bearer <token>`, or null. Never read from the URL. */
export function bearerToken(request: Request): string | null {
  const header = request.headers.get('authorization') ?? '';
  const [scheme, ...rest] = header.split(' ');
  const token = rest.join(' ').trim();
  return scheme.toLowerCase() === 'bearer' && token ? token : null;
}

const NO_TOKEN: AgentProblem = {
  code: 'unauthorized',
  status: 401,
  message: 'Send the site token as `Authorization: Bearer <token>`.'
};

/** The site the request's token names, or the problem to answer with. */
export async function tokenSite(request: Request): Promise<Show | AgentProblem> {
  const token = bearerToken(request);
  return token ? agentSiteFor(token) : NO_TOKEN;
}

/** An answer or a problem as its response. A refused request says when to try again. */
export function answer(value: object | AgentProblem, status = 200, headers?: HeadersInit): Response {
  if (!isProblem(value)) return Response.json(value, { status, headers });
  const { code, message, status: failed, retryAfterSeconds, fields } = value;
  return Response.json(
    { error: { code, message, ...(fields && { fields }) } },
    {
      status: failed,
      headers: {
        ...Object.fromEntries(new Headers(headers)),
        ...(retryAfterSeconds !== undefined && retryAfterSeconds > 0 && { 'retry-after': String(retryAfterSeconds) })
      }
    }
  );
}

const unreadable = (detail: string): AgentProblem => ({
  code: 'bad_request',
  status: 400,
  message: `That request body could not be read: ${detail}`
});

/** The JSON body as `schema` reads it, or the problem to answer with. */
export async function body<S extends v.GenericSchema>(
  request: Request,
  schema: S
): Promise<v.InferOutput<S> | AgentProblem> {
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return unreadable('send JSON.');
  }
  const result = v.safeParse(schema, json);
  return result.success ? result.output : unreadable(v.summarize(result.issues));
}

/** Methods a route does not answer, with the ones it does. */
export const methodNotAllowed = (allowed: string[]) =>
  answer({ code: 'bad_request', status: 405, message: `Use ${allowed.join(' or ')} here.` }, 405, {
    allow: allowed.join(', ')
  });
