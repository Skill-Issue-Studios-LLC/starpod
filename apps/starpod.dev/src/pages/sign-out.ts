import type { APIRoute } from 'astro';

import { auth } from '../server/auth';

export const prerender = false;

export const POST: APIRoute = async ({ request }) => {
  const signedOut = await auth.api.signOut({ headers: request.headers, asResponse: true });
  const headers = new Headers({ Location: '/sign-in' });
  for (const cookie of signedOut.headers.getSetCookie()) {
    headers.append('Set-Cookie', cookie);
  }
  return new Response(null, { status: 303, headers });
};
