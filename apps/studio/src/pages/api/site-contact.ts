import type { APIRoute } from 'astro';
import { jsonError } from 'starpod/src/lib/api-errors.ts';

import { isProblem } from '../../lib/agent-api';
import { bearerToken, body, methodNotAllowed } from '../../server/agent-http';
import { NOT_AVAILABLE, passOn, PassedOnSchema, type ContactProblem } from '../../server/contact';
import { showIdOf } from '../../server/contact-token';

export const prerender = false;

const refusal = ({ status, code, message, hint, retryAfterSeconds }: ContactProblem) =>
  jsonError(status, code, message, hint, retryAfterSeconds ? { 'retry-after': String(retryAfterSeconds) } : undefined);

/**
 * Where the server of every show's site sends what its contact form was
 * given (apps/hosted-site/src/pages/api/contact.ts). The answer goes to the
 * visitor as it is, in the shape the starpod package's form reads.
 */
export const POST: APIRoute = async ({ request }) => {
  const showId = showIdOf(bearerToken(request) ?? '');
  if (!showId) return refusal(NOT_AVAILABLE);
  const sent = await body(request, PassedOnSchema);
  if (isProblem(sent)) return jsonError(sent.status, sent.code, sent.message);
  const problem = await passOn(showId, sent);
  return problem ? refusal(problem) : Response.json({ message: 'Thanks! Your message is on its way to the show.' });
};

export const ALL: APIRoute = () => methodNotAllowed(['POST']);
