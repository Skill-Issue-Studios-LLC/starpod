import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { magicLink } from 'better-auth/plugins';

import { db } from './db';
import * as schema from './db/schema';
import { platform } from './platform';

export const auth = betterAuth({
  // BETTER_AUTH_SECRET and BETTER_AUTH_URL come from the environment. In
  // dev Better Auth uses a fixed secret, and the origin is whichever
  // localhost port the server runs on.
  baseURL: process.env.BETTER_AUTH_URL ?? {
    allowedHosts: ['localhost:*', '127.0.0.1:*'],
    protocol: 'http'
  },
  database: drizzleAdapter(db, { provider: 'sqlite', schema }),
  // Counted in the database, so the limit holds across server instances.
  rateLimit: { storage: 'database' },
  plugins: [
    magicLink({
      expiresIn: 60 * 30,
      sendMagicLink: ({ email, url }) => platform.mailer.sendSignInLink(email, url)
    })
  ]
});

export type SignedIn = {
  user: typeof auth.$Infer.Session.user;
  session: typeof auth.$Infer.Session.session;
};
