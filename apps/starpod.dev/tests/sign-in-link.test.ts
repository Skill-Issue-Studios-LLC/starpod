import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { magicLink } from 'better-auth/plugins';
import { describe, expect, it } from 'vitest';

import { sendSignInLink } from '../src/server/sign-in-link';

const ORIGIN = 'http://localhost:4321';

function setup() {
  const sent: string[] = [];
  const auth = betterAuth({
    baseURL: ORIGIN,
    secret: 'a-test-secret-that-is-long-enough-to-pass',
    database: memoryAdapter({ user: [], session: [], account: [], verification: [], rateLimit: [] }),
    // As in production (src/server/auth.ts): counted in the database.
    rateLimit: { enabled: true, storage: 'database' },
    plugins: [magicLink({ sendMagicLink: ({ email }) => void sent.push(email) })]
  });
  return { auth, sent };
}

const formPost = (ip: string) =>
  new Request(`${ORIGIN}/sign-in`, {
    method: 'POST',
    headers: {
      origin: ORIGIN,
      'x-forwarded-for': ip,
      'content-type': 'application/x-www-form-urlencoded'
    },
    body: 'email=host%40show.fm'
  });

describe('sendSignInLink', () => {
  it('sends a link', async () => {
    const { auth, sent } = setup();
    expect(await sendSignInLink(auth, formPost('203.0.113.1'), 'host@show.fm')).toBe(true);
    expect(sent).toEqual(['host@show.fm']);
  });

  it('stops sending once one address passes the magic-link rate limit', async () => {
    const { auth, sent } = setup();
    const results = [];
    for (let i = 0; i < 7; i++) {
      results.push(await sendSignInLink(auth, formPost('203.0.113.2'), 'host@show.fm'));
    }
    expect(results).toEqual([true, true, true, true, true, false, false]);
    expect(sent).toHaveLength(5);
    // Another visitor is not caught by the first one's limit.
    expect(await sendSignInLink(auth, formPost('203.0.113.3'), 'host@show.fm')).toBe(true);
  });
});
