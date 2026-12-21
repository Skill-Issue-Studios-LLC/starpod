/**
 * Where a sign-in link may return to: a path on this site, else `/app`. A
 * second slash or a backslash would make it another host's, and browsers
 * drop tabs and newlines from a URL, so `/<tab>/evil.example` would too.
 * Better Auth refuses the encoded forms of either slash.
 */
export function returnPath(next: unknown): string {
  return typeof next === 'string' && /^\/(?!\/)/.test(next) && !/[\\\s\p{Cc}]|^\/%(2f|5c)/iu.test(next) ? next : '/app';
}

type Auth = { handler: (request: Request) => Promise<Response> };

/**
 * Asks Better Auth to email a sign-in link. It goes through `auth.handler`
 * rather than `auth.api`, so the request meets the same rate limit as a
 * POST to /api/auth/sign-in/magic-link. Returns false when that limit
 * refuses it; any other failure throws. The link signs in and goes to
 * `next`, if `returnPath` allows it.
 */
export async function sendSignInLink(auth: Auth, request: Request, email: string, next = '/app'): Promise<boolean> {
  // Keep the visitor's headers (client IP, origin, cookies) so the limit
  // counts them, but this body is JSON.
  const headers = new Headers(request.headers);
  headers.set('content-type', 'application/json');
  headers.delete('content-length');
  const response = await auth.handler(
    new Request(new URL('/api/auth/sign-in/magic-link', request.url), {
      method: 'POST',
      headers,
      body: JSON.stringify({ email, callbackURL: returnPath(next) })
    })
  );
  if (response.status === 429) {
    return false;
  }
  if (!response.ok) {
    throw new Error(`Sending a sign-in link failed: ${response.status} ${await response.text()}`);
  }
  return true;
}
