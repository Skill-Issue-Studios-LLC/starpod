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
