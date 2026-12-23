import { defineMiddleware } from 'astro:middleware';
import { getSessionCookie } from 'better-auth/cookies';

// Signed-in only: the app's pages, and the API they call.
const APP = /^\/app(\/|$)/;
const API = /^\/api\/(shows|slugs|feed|claim)(\/|$)/;

export const onRequest = defineMiddleware(async (context, next) => {
  const { pathname } = context.url;
  const page = APP.test(pathname);
  if (!page && !API.test(pathname)) {
    return next();
  }
  const signedOut = () =>
    page ? context.redirect('/sign-in') : Response.json({ error: 'Sign in first.' }, { status: 401 });
  // With no session cookie there is no session to look up, so a visitor
  // who has never signed in is turned away before the auth and database
  // clients load: on a cold start, loading them is most of the wait.
  if (!getSessionCookie(context.request.headers)) {
    return signedOut();
  }
  // Imported here so the prerendered landing page never opens the database.
  const { auth } = await import('./server/auth');
  const signedIn = await auth.api.getSession({ headers: context.request.headers });
  if (!signedIn) {
    return signedOut();
  }
  context.locals.signedIn = signedIn;
  return next();
});
