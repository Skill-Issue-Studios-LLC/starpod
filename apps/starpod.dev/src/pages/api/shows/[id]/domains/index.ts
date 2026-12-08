import type { APIRoute } from 'astro';
import * as v from 'valibot';

import { connectDomain, listDomains } from '../../../../../server/domains';
import { ownedShow, problem } from '../../../../../server/owner';

export const prerender = false;

/** The show's domains, each freshly checked. */
export const GET: APIRoute = async ({ params, request }) => {
  const owned = await ownedShow(request, params.id);
  if (owned instanceof Response) return owned;
  return Response.json({
    domains: await listDomains(owned.show),
    email: owned.signedIn.user.email
  });
};

const ConnectSchema = v.object({ name: v.pipe(v.string(), v.maxLength(300)) });

/** Connects a domain the customer owns. */
export const POST: APIRoute = async ({ params, request }) => {
  const owned = await ownedShow(request, params.id);
  if (owned instanceof Response) return owned;
  const body = v.safeParse(
    ConnectSchema,
    await request.json().catch(() => null)
  );
  if (!body.success)
    return problem(400, 'Send the domain as { "name": "myshow.fm" }.');
  const result = await connectDomain(owned.show, body.output.name);
  return result.ok
    ? Response.json(result.value, { status: 201 })
    : problem(result.status, result.message);
};
