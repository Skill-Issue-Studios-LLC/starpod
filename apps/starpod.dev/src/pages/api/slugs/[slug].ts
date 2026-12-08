import type { APIRoute } from 'astro';

import { slugAvailable } from '../../../server/onboarding';
import { slugProblem } from '../../../lib/slug';

export const prerender = false;

/** Whether a show could take this address. */
export const GET: APIRoute = async ({ params }) => {
  const slug = params.slug ?? '';
  const reason = slugProblem(slug);
  if (reason) return Response.json({ available: false, reason });
  return (await slugAvailable(slug))
    ? Response.json({ available: true })
    : Response.json({ available: false, reason: 'Another show has that address.' });
};
