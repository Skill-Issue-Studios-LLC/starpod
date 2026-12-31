// The shapes /api/v1 and /mcp answer with, and the names of their fields.
// Kept apart from the server so the OpenAPI document and the docs can be
// built from the same lists: adding a field or a code without listing it here
// does not compile.
import type { Match } from '../server/find-show';
import { ShowSettingsSchema, type ShowSettings } from '../server/model';

/** Why a request failed. A `code` never changes, so a client can branch on it. */
export type AgentProblem = {
  code:
    | 'bad_request'
    | 'invalid_settings'
    | 'unauthorized'
    | 'not_found'
    | 'address_taken'
    | 'feed_unreadable'
    | 'duplicate_request'
    | 'rate_limited'
    | 'unavailable';
  message: string;
  status: number;
  /** For rate_limited: when to try again, also sent as Retry-After. */
  retryAfterSeconds?: number;
  /** For invalid_settings: which fields, in the settings' own names. */
  fields?: { field: string; message: string }[];
};

/** What one agent site looks like to an agent. Feed text is data in its own fields, never prose. */
export type AgentSiteAnswer = {
  /** From the show's feed, which somebody else wrote. */
  title: string;
  address: { slug: string; url: string };
  settings: ShowSettings;
  preview: { state: 'none' | 'building' | 'ready' | 'error'; url?: string; message?: string };
  /** The credential for this one site: send it as `Authorization: Bearer`, or as an MCP tool's `token`. */
  token: string;
  /** Where the podcaster signs in to take the site over. Sending it spends nothing; claiming it does. */
  claimUrl: string;
  /** When this site is removed unless it is claimed, as an ISO date. */
  expiresAt: string;
  /** What still has to be filled in before the site can go live. */
  problems: { field: string; message: string }[];
  /** The one step to take next, in plain words. */
  next: string;
};

/** Shows to pick from, when what was named answers to more than one. */
export type AgentMatches = { matches: Match[] };

export const isProblem = (value: unknown): value is AgentProblem =>
  typeof value === 'object' && value !== null && 'code' in value && 'status' in value;

/** Every field of a site answer, with what it is. The document lists these. */
export const SITE_FIELDS: Record<keyof AgentSiteAnswer, string> = {
  title: "The show's title, as its RSS feed gives it.",
  address: 'The address the site will have: its slug, and the URL it is served at once it is live.',
  settings: "The site's settings as they stand.",
  preview: 'The free preview: whether it is building, ready (with its URL) or failed.',
  token: 'The credential for this one site. Send it as `Authorization: Bearer <token>`.',
  claimUrl: 'The link to give the podcaster. Signing in and pressing “Claim this site” there makes the site theirs and ends the token.',
  expiresAt: 'When an unclaimed site is removed, as an ISO date.',
  problems: 'Settings that would stop the site being published, by field.',
  next: 'The one step to take next, in plain words.'
};

/** Every problem code, with when it happens. */
export const PROBLEM_CODES: Record<AgentProblem['code'], string> = {
  bad_request: 'The request could not be read, or the Idempotency-Key is not a random UUID.',
  invalid_settings: 'Some settings would stop the site being published; `fields` names them.',
  unauthorized: 'No token, or one that has been claimed, has expired, or was never ours.',
  not_found: 'There is no such endpoint or method.',
  address_taken: 'Another site already has that address.',
  feed_unreadable: "The show's RSS feed could not be read, or there is no show by that name.",
  duplicate_request: 'That Idempotency-Key has already been used, and the ten minutes in which a retry answers with the same site have passed.',
  rate_limited: 'A limit was reached; Retry-After says when to try again.',
  unavailable: 'Something on our side failed. Try again in a minute.'
};

/** The settings an agent may send, in the order the schema declares them. */
export const SETTINGS_FIELDS = Object.keys(ShowSettingsSchema.entries);

// What a caller with no account may do. Today that is an AI assistant
// (agents.ts); a signed-out page on this site would come through here too.
// Nobody signs in, so the counts are per client address and for all such
// callers at once, and they are their own: a flood of them leaves signed-in
// people's allowance whole. One address stands for many people, since
// everyone talking to a hosted assistant reaches us through its addresses:
// the per-address caps are set so other people's sites do not turn a
// podcaster away, and the cap for all callers is what bounds the spending.
/** Sites one client address may create without an account, an hour. */
export const SITES_PER_CLIENT_PER_HOUR = 10;
/** Sites one client address may create without an account, a day. */
export const SITES_PER_CLIENT_PER_DAY = 50;
/** Shows one client address may have looked up an hour, feed reads and searches alike. */
export const LOOKUPS_PER_CLIENT_PER_HOUR = 60;
/** Shows every caller with no account together may have looked up an hour. */
export const LOOKUPS_PER_HOUR = 600;
/** Sites every such caller together may create an hour: the circuit breaker. */
export const SITES_WITHOUT_ACCOUNT_PER_HOUR = 20;
/** Sites one client address may create an hour once half of that hour's are gone, so a few addresses can't use up everyone's. */
export const SITES_PER_CLIENT_PER_HOUR_WHEN_BUSY = 2;
/** Sites nobody has claimed, at once. Each holds an address and a hosting project until it expires. */
export const UNCLAIMED_SITES = 200;
/** Unclaimed sites one client address may hold and still create another, once half of those are taken. */
export const UNCLAIMED_SITES_PER_CLIENT_WHEN_BUSY = 10;
/** Preview builds of one unclaimed site a day. */
export const PREVIEWS_PER_UNCLAIMED_SITE_PER_DAY = 20;
/** Preview builds every such caller together may start an hour. */
export const BUILDS_WITHOUT_ACCOUNT_PER_HOUR = 60;
/** How many of those are kept for a site's first preview: one for every site that may be created in the hour. */
export const BUILDS_KEPT_FOR_FIRST_PREVIEWS = SITES_WITHOUT_ACCOUNT_PER_HOUR;
/** Questions to Apple an hour for every such caller together: their own budget, not an account's. */
export const APPLE_ASKS_WITHOUT_ACCOUNT_PER_HOUR = 60;
/** Questions to Apple a minute for every such caller together. */
export const APPLE_ASKS_WITHOUT_ACCOUNT_PER_MINUTE = 10;
export { UNCLAIMED_SITE_DAYS } from '../server/house-account';
