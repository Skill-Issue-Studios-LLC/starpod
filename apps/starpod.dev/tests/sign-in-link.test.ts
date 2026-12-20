import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { magicLink } from 'better-auth/plugins';
import { describe, expect, it } from 'vitest';

import { returnPath, sendSignInLink } from '../src/server/sign-in-link';

const ORIGIN = 'http://localhost:4321';

function setup() {
  const sent: string[] = [];
  const links: string[] = [];
  const auth = betterAuth({
    baseURL: ORIGIN,
    secret: 'a-test-secret-that-is-long-enough-to-pass',
    database: memoryAdapter({ user: [], session: [], account: [], verification: [], rateLimit: [] }),
    // As in production (src/server/auth.ts): counted in the database.
    rateLimit: { enabled: true, storage: 'database' },
    plugins: [magicLink({ sendMagicLink: ({ email, url }) => void (sent.push(email), links.push(url)) })]
  });
  return { auth, sent, links };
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

describe('returnPath', () => {
  it('keeps a path on this site', () => {
    expect(returnPath('/claim/abc')).toBe('/claim/abc');
    expect(returnPath('/app/show?x=1#plan')).toBe('/app/show?x=1#plan');
    expect(returnPath('/')).toBe('/');
  });

  it('falls back to /app for anything that could leave the site', () => {
    for (const next of [
      undefined,
      null,
      '',
      'claim/abc',
      'https://evil.example/',
      '//evil.example',
      '/\\evil.example',
      '/\\/evil.example',
      '\\evil.example',
      '/\t/evil.example',
      '/\n/evil.example',
      ' /app',
      '/%2Fevil.example',
      '/%5cevil.example',
      'javascript:alert(1)'
    ]) {
      expect(returnPath(next), String(next)).toBe('/app');
    }
  });

  it('is where the sign-in link goes', async () => {
    const { auth, links } = setup();
    await sendSignInLink(auth, formPost('203.0.113.4'), 'host@show.fm', '/claim/abc');
    await sendSignInLink(auth, formPost('203.0.113.4'), 'host@show.fm', '//evil.example');
    expect(links.map((link) => new URL(link).searchParams.get('callbackURL'))).toEqual(['/claim/abc', '/app']);
  });
});
