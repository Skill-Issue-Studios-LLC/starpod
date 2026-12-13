import type { APIRoute } from 'astro';

import { fakeControls } from '../../../../../server/platform';

export const prerender = false;

/** Stands in for setting the DNS records: the fake host now sees them. */
export const POST: APIRoute = ({ params }) =>
  params.name && fakeControls.verifyDomain?.(params.name)
    ? new Response(null, { status: 204 })
    : new Response('Not found', { status: 404 });
