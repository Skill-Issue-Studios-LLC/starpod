// What every /api/v1 route does at its edge: read the bearer token, parse
// the body, and turn an answer or an AgentProblem into a response. Cookies
// are never read here, so a signed-in visitor's session grants nothing: the
// token in the Authorization header is the only credential.
import type { APIRoute } from 'astro';
import { DrizzleQueryError } from 'drizzle-orm/errors';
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

/** What to answer when something nobody foresaw broke, the database for one. It is logged here. */
export function unavailable(error: unknown): AgentProblem {
  // Drizzle's own error repeats the query's values, and a site's token is one of them.
  console.error('[agents] a request failed', error instanceof DrizzleQueryError ? error.cause : error);
  return { code: 'unavailable', status: 503, message: 'Something on our side failed. Try again in a minute.' };
}

/** A route whose failures are answered in the shape its refusals have, not with the error page. */
export const agentRoute =
  (route: APIRoute): APIRoute =>
  async (context) => {
    try {
      return await route(context);
    } catch (error) {
      return answer(unavailable(error));
    }
  };

const unreadable = (detail: string): AgentProblem => ({
  code: 'bad_request',
  status: 400,
  message: `That request body could not be read: ${detail}`
});

/** The most a request body may be. A site's settings are small, and we store them. */
export const BODY_MAX = 128 * 1024;

const tooBig: AgentProblem = {
  code: 'bad_request',
  status: 413,
  message: `That request body is longer than ${Math.floor(BODY_MAX / 1024)} KB. Send less.`
};

/**
 * The body as text, or the problem to answer with. Counted as it arrives and
 * dropped the moment it is over, so nothing unbounded is ever held.
 */
export async function text(request: Request, max = BODY_MAX): Promise<string | AgentProblem> {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > max) return tooBig;
  const reader = request.body?.getReader();
  if (!reader) return '';
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > max) {
      await reader.cancel();
      return tooBig;
    }
    parts.push(value);
  }
  const whole = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    whole.set(part, at);
    at += part.length;
  }
  return new TextDecoder().decode(whole);
}

/** The JSON body as `schema` reads it, or the problem to answer with. */
export async function body<S extends v.GenericSchema>(
  request: Request,
  schema: S
): Promise<v.InferOutput<S> | AgentProblem> {
  const sent = await text(request);
  if (isProblem(sent)) return sent;
  let json: unknown;
  try {
    json = JSON.parse(sent);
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
