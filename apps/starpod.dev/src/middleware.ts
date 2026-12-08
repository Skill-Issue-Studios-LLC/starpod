import { defineMiddleware } from 'astro:middleware';

export const onRequest = defineMiddleware(async (context, next) => {
  const { pathname } = context.url;
  if (pathname !== '/app' && !pathname.startsWith('/app/')) {
    return next();
  }
  // Imported here so the prerendered landing page never opens the database.
  const { auth } = await import('./server/auth');
  const signedIn = await auth.api.getSession({ headers: context.request.headers });
  if (!signedIn) {
    return context.redirect('/sign-in');
  }
  context.locals.signedIn = signedIn;
  return next();
});
