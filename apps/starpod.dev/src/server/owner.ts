import type { SignedIn } from './auth';
import { getShow } from './db/store';
import type { Show } from './model';

export const problem = (status: number, message: string) =>
  Response.json({ error: message }, { status });

/**
 * The signed-in user's show, or the response to send instead: 401 signed
 * out, 404 for a show that is missing or someone else's (the same answer, so
 * ids cannot be probed).
 */
export async function ownedShow(
  request: Request,
  id: string | undefined
): Promise<{ show: Show; signedIn: SignedIn } | Response> {
  const { auth } = await import('./auth');
  const signedIn = await auth.api.getSession({ headers: request.headers });
  if (!signedIn) return problem(401, 'Sign in again to manage your show.');
  const show = id ? await getShow(id) : undefined;
  if (!show || show.ownerId !== signedIn.user.id)
    return problem(404, 'No such show.');
  return { show, signedIn };
}
