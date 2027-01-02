declare namespace App {
  interface Locals {
    /** Set by the middleware on /app/**, which redirects when signed out. */
    signedIn: import('./server/auth').SignedIn;
  }
}
