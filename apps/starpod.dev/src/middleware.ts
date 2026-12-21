import { defineMiddleware } from 'astro:middleware';

// Signed-in only: the app's pages, and the API they call.
const APP = /^\/app(\/|$)/;
const API = /^\/api\/(shows|slugs|feed|claim)(\/|$)/;

export const onRequest = defineMiddleware(async (context, next) => {
  const { pathname } = context.url;
  const page = APP.test(pathname);
  if (!page && !API.test(pathname)) {
    return next();
  }
  // Imported here so the prerendered landing page never opens the database.
  const { auth } = await import('./server/auth');
  const signedIn = await auth.api.getSession({ headers: context.request.headers });
  if (!signedIn) {
    return page
      ? context.redirect('/sign-in')
      : Response.json({ error: 'Sign in first.' }, { status: 401 });
  }
  context.locals.signedIn = signedIn;
  return next();
});
