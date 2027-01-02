// How a show's site proves to Studio which show it is, when it passes on a
// message from its contact form. The token goes out in the site's uploaded
// files (contact.json), which only its server function reads.
import { createHmac, timingSafeEqual } from 'node:crypto';

const macOf = (showId: string) =>
  createHmac('sha256', process.env.BETTER_AUTH_SECRET ?? 'starpod-dev')
    .update(JSON.stringify(['contact', showId]))
    .digest('base64url');

/**
 * `<show id>.<keyed hash of it>`. It names the show and not its owner, so a
 * site built before a claim writes to whoever owns the show now. All it
 * allows is a message to that owner, within the caps in limits.ts.
 */
export const contactToken = (showId: string) => `${showId}.${macOf(showId)}`;

/** The id of the show `token` was made for, or undefined if Studio didn't make it. */
export function showIdOf(token: string): string | undefined {
  const dot = token.lastIndexOf('.');
  const showId = token.slice(0, Math.max(dot, 0));
  const given = Buffer.from(token.slice(dot + 1));
  const made = Buffer.from(macOf(showId));
  return showId && given.length === made.length && timingSafeEqual(given, made) ? showId : undefined;
}
