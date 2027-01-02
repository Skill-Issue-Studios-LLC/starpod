import { defineMiddleware } from 'astro:middleware';
import { getSessionCookie } from 'better-auth/cookies';

import { cameByDeadLink, DEAD_LINK_SIGN_IN } from './server/sign-in-link';

// Signed-in only: the app's pages, and the API they call.
const APP = /^\/app(\/|$)/;
const API = /^\/api\/(shows|slugs|feed|claim)(\/|$)/;
const CLAIM = /^\/api(\/claim\/[^/]+)$/;

export const onRequest = defineMiddleware(async (context, next) => {
  const { pathname } = context.url;
  // The error page keeps the failed address, whose session lookup may be what failed.
  if (context.routePattern === '/500') return next();
  const page = APP.test(pathname);
  if (!page && !API.test(pathname)) {
    return next();
  }
  // The billing link and the claim button open the API as a page, where JSON would be all there is to see.
  const opened = page || context.request.headers.get('sec-fetch-mode') === 'navigate';
  const claim = CLAIM.exec(pathname)?.[1];
  const signedOut = () =>
    opened
      ? context.redirect(
          claim ? `/sign-in?next=${encodeURIComponent(claim)}` : cameByDeadLink(context.url) ? DEAD_LINK_SIGN_IN : '/sign-in'
        )
      : Response.json({ error: 'You’re signed out. Sign in again in another tab, then try again here.' }, { status: 401 });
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
