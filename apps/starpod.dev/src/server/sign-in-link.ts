type Auth = { handler: (request: Request) => Promise<Response> };

/**
 * Asks Better Auth to email a sign-in link. It goes through `auth.handler`
 * rather than `auth.api`, so the request meets the same rate limit as a
 * POST to /api/auth/sign-in/magic-link. Returns false when that limit
 * refuses it; any other failure throws.
 */
export async function sendSignInLink(auth: Auth, request: Request, email: string): Promise<boolean> {
  // Keep the visitor's headers (client IP, origin, cookies) so the limit
  // counts them, but this body is JSON.
  const headers = new Headers(request.headers);
  headers.set('content-type', 'application/json');
  headers.delete('content-length');
  const response = await auth.handler(
    new Request(new URL('/api/auth/sign-in/magic-link', request.url), {
      method: 'POST',
      headers,
      body: JSON.stringify({ email, callbackURL: '/app' })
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
