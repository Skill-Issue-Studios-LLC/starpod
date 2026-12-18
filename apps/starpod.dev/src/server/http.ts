// What every API route does at its edge: find the signed-in owner's show,
// and parse the request body with valibot.
import * as v from 'valibot';

import { getShow } from './db/store';
import type { Show, ShowSettings, Target } from './model';
import { Busy, CannotGoLive, deploy, NotOwned } from './publish';

export const problem = (error: string, status: number, headers?: HeadersInit) =>
  Response.json({ error }, { status, headers });

/** A limit's refusal: 429, with when to ask again when there is a when. */
export const tooMany = ({ message, retryAfterSeconds }: { message: string; retryAfterSeconds: number }) =>
  problem(message, 429, retryAfterSeconds > 0 ? { 'retry-after': String(retryAfterSeconds) } : undefined);

/** The signed-in user, as the limits know them. */
export const accountOf = (locals: App.Locals) => ({
  id: locals.signedIn.user.id,
  email: locals.signedIn.user.email
});

/** What a request about a show the signed-in user does not own gets. */
export const noSuchShow = () => problem('No such show.', 404);

/** The show, if the signed-in user owns it; otherwise a 404 to return. */
export async function ownedShow(locals: App.Locals, id: string | undefined): Promise<Show | Response> {
  const show = id ? await getShow(id) : undefined;
  return show && show.ownerId === locals.signedIn.user.id
    ? show
    : noSuchShow();
}

/** The JSON body as `schema` reads it; otherwise a 400 to return. */
export async function parseBody<S extends v.GenericSchema>(
  request: Request,
  schema: S
): Promise<v.InferOutput<S> | Response> {
  let json: unknown;
  try {
    json = await request.json();
  } catch {
    return problem('Send JSON.', 400);
  }
  const result = v.safeParse(schema, json);
  return result.success ? result.output : problem(v.summarize(result.issues), 400);
}

/**
 * Deploys `settings` for the show and answers with the building deployment,
 * or why it could not start. Publish and Preview pass the draft the settings
 * page saved and sent, so another save landing meanwhile isn't what builds.
 */
export async function build(show: Show, target: Target, settings: ShowSettings) {
  try {
    return Response.json(await deploy(show, target, settings), { status: 202 });
  } catch (error) {
    // Starpod's config check. The settings page names these fields before
    // Publish is pressed, so this is the backstop for one it missed.
    if (error instanceof Busy) return problem(error.message, 409);
    // The plan ended while the request was on its way.
    if (error instanceof CannotGoLive) return problem(error.message, 402);
    if (error instanceof NotOwned) return noSuchShow();
    if (error instanceof Error && error.message.startsWith('[starpod]')) {
      return problem(error.message.replace(/\n\nSee .*$/s, ''), 422);
    }
    throw error;
  }
}
