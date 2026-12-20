// Claim links: a trial show's owner hands the show to whoever opens the link
// and signs in. The token is a bearer secret, kept plain so the owner can
// copy the link again; it names a trial show with no billing attached.
import { randomBytes } from 'node:crypto';

export const newClaimToken = () => randomBytes(32).toString('base64url');

export const claimUrl = (origin: string, token: string) => `${origin}/claim/${token}`;
