// Sites an AI assistant or tool makes for a podcaster, with no account. One
// agent-made site is an ordinary trial show owned by the house account
// (house-account.ts) with its claim link out from the moment it is created.
// That claim token is the agent's whole credential: it reads and edits the
// one site it names, and nothing else. Whoever opens the claim link and signs
// in becomes the owner, which spends the token, so the agent's access ends
// where the person's ownership begins. An agent can never publish, pay,
// connect a domain or see an email address.
//
// The REST routes under /api/v1 and the MCP server at /mcp are two faces of
// what is in here. This file is the agent-facing one; what it stands on —
// the house account, the caps, the creation write and the expiry pass — is
// named for a site made without an account, whoever the caller is, so a
// signed-out page on this site could be one too.
import { createHmac } from 'node:crypto';
import { isIP } from 'node:net';

import { ipAddress } from '@vercel/functions';
import * as v from 'valibot';

import {
  SETTINGS_FIELDS,
  type AgentMatches,
  type AgentProblem,
  type AgentSiteAnswer
} from '../lib/agent-api';
import { draftProblems, urlProblem } from '../lib/fields';
import { slugProblem } from '../lib/slug';
import { claimUrl, newClaimToken } from './claim';
import {
  changeDraft,
  deploymentsOf,
  ensureAccount,
  getShowByClaimToken,
  slugTaken,
  showByCreationKey,
  createdAtOf,
  type Creation
} from './db/store';
import { FeedError } from './feed';
import { AppleId, findShow } from './find-show';
import { HOUSE_ACCOUNT, isHouseAccount } from './house-account';
import { canLookUpShow, roomForAnotherSite, UNCLAIMED_SITE_DAYS, startPreview, type Account } from './limits';
import { ShowSettingsSchema, type Deployment, type Show, type ShowSettings } from './model';
import { createShow, firstPreview, suggestSlug } from './onboarding';
import { deployPreview, refreshDeployment } from './publish';
import { SITES_DOMAIN } from './platform';

/** The house account as the limits know it. Every agent site is created for this one. */
export const houseAccount: Account = { id: HOUSE_ACCOUNT.id, email: HOUSE_ACCOUNT.email };

const DAY_MS = 24 * 60 * 60_000;

/** When an unclaimed agent site is removed, counted from when it was created. */
export const expiresAt = (createdAt: Date) => new Date(createdAt.getTime() + UNCLAIMED_SITE_DAYS * DAY_MS);

/**
 * Who is asking, as a keyed hash of the client's address: the only thing
 * stored about it, so a creation can be counted per client without keeping
 * anybody's address. Vercel overwrites the forwarding headers `ipAddress`
 * reads, so a client cannot claim another's address. Off Vercel there is
 * none, and every caller shares one bucket.
 */
export const clientOf = (request: Request): string => clientAt(ipAddress(request));

/** The same for an address already read, such as the one a show's site saw a visitor at. */
export const clientAt = (ip: string | null | undefined): string => keyed(`ip\n${networkOf(ip ?? 'unknown')}`);

/** The address, or for IPv6 the /64 it is in: one connection is given all of those. */
export function networkOf(address: string): string {
  if (isIP(address) !== 6) return address;
  // The URL parser writes an address one way, however it was sent.
  const [head, tail] = new URL(`http://[${address.replace(/%.*$/, '')}]`).hostname.slice(1, -1).split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const groups = tail === undefined ? left : [...left, ...Array<string>(8 - left.length - right.length).fill('0'), ...right];
  // An IPv4 address written as IPv6 is that one address.
  if (groups.slice(0, 5).every((group) => group === '0') && groups[5] === 'ffff') {
    return groups.slice(6).flatMap((group) => [parseInt(group, 16) >> 8, parseInt(group, 16) & 255]).join('.');
  }
  return `${groups.slice(0, 4).join(':')}::/64`;
}

const keyed = (value: string) =>
  createHmac('sha256', process.env.BETTER_AUTH_SECRET ?? 'starpod-dev')
    .update(value)
    .digest('base64url')
    .slice(0, 32);

/** How long after a creation the same key answers with the site it made. */
const REPLAY_MS = 10 * 60_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Whether the Idempotency-Key is a UUID with randomness in it. A random v4
 * UUID has 32 hex digits from 16 values, so having fewer than 8 of those
 * values means it was written by hand: 0000-, 1234- and the like.
 */
const randomUuid = (key: string) => UUID.test(key) && new Set(key.replaceAll('-', '').toLowerCase()).size >= 8;

/**
 * An Idempotency-Key as it is stored: bound to the request it came with, so
 * the same key sent for another show never answers with this site's token.
 * The client's address is deliberately not part of it. The key must be a
 * random UUID, which nobody else can guess, and a hosted assistant's address
 * can change between its tries — scoping by address would turn its retry
 * into a second site.
 */
const keyFor = (idempotencyKey: string, { show, appleId, slug }: CreateSite) =>
  keyed(['key', idempotencyKey, show.trim(), appleId ?? '', slug ?? ''].join('\n'));

const problem = (code: AgentProblem['code'], status: number, message: string): AgentProblem => ({ code, status, message });

/** The site a claim token names, if an agent made it. A person's own claim link never authenticates an agent. */
export async function agentSiteFor(token: string): Promise<Show | AgentProblem> {
  const show = token ? await getShowByClaimToken(token) : undefined;
  // getShowByClaimToken finds only trial shows, so a site that has been
  // claimed or has subscribed is already gone from here. Owning it is what
  // makes it the agents': a link a signed-in owner put out is not.
  if (!show || !isHouseAccount(show.ownerId)) {
    return problem('unauthorized', 401, 'This site token is not valid. It was claimed, it expired, or it was never ours.');
  }
  return show;
}

/** The newest preview and where it stands, asking the host about one still building. */
async function previewOf(showId: string): Promise<AgentSiteAnswer['preview']> {
  const previews = (await deploymentsOf(showId)).filter((d) => d.target === 'preview');
  // Newest first. One that got stuck may still be marked as building behind it.
  const [newest] = previews;
  if (newest?.state !== 'building') return stateOf(newest);
  const now = await refreshDeployment(newest.id).catch((error: unknown) => {
    console.error('[agents] could not check on a preview', error);
    return newest;
  });
  if (now?.state === 'building') return { state: 'building' };
  return stateOf(now ?? previews.find((d) => d.state !== 'building'));
}

const stateOf = (preview: Deployment | undefined): AgentSiteAnswer['preview'] => {
  if (preview?.state === 'ready') {
    return { state: 'ready', url: /^https?:/.test(preview.url) ? preview.url : `https://${preview.url}` };
  }
  if (preview?.state === 'error') return { state: 'error', message: preview.message };
  return { state: 'none' };
};

/** The one step to take next, from what the site still needs. */
function nextStep(preview: AgentSiteAnswer['preview'], problems: AgentSiteAnswer['problems']): string {
  if (problems.length > 0) return 'Fix the fields listed in `problems`, then update the settings.';
  if (preview.state === 'building') return 'Wait about a minute, then read the site again until the preview is ready.';
  if (preview.state === 'ready') {
    return 'Give the podcaster the claim link. They sign in and press “Claim this site” there; then the site is theirs and your token stops working.';
  }
  return 'Build the preview, then read the site again until it is ready.';
}

/** How one agent site answers, for every face. */
export async function siteAnswer(show: Show, origin: string, createdAt?: Date): Promise<AgentSiteAnswer> {
  const made = createdAt ?? (await createdAtOf(show.id)) ?? new Date();
  const preview = await previewOf(show.id);
  const problems = draftProblems(show.draft).map(({ field, message }) => ({ field, message }));
  return {
    title: show.feed.title,
    address: { slug: show.slug, url: `https://${show.slug}.${SITES_DOMAIN}` },
    settings: show.draft,
    preview,
    token: show.claimToken ?? '',
    claimUrl: claimUrl(origin, show.claimToken ?? ''),
    expiresAt: expiresAt(made).toISOString(),
    problems,
    next: nextStep(preview, problems)
  };
}

/** What an agent sends to create a site, beside its Idempotency-Key. */
export const CreateSiteSchema = v.object({
  /** The show's name, a link to it, or its RSS feed address. */
  show: v.pipe(v.string(), v.minLength(1)),
  /** Apple Podcasts' number for the show, from an earlier answer's `matches`. */
  appleId: v.optional(AppleId),
  /** The address to ask for, `<slug>.starpod.studio`. One is suggested from the show's title. */
  slug: v.optional(v.string())
});

/**
 * Settings to change, a field at a time; the rest stay as they are. Loose, so
 * a field that is not a setting reaches patchAgentSettings and is named back
 * instead of being dropped without a word.
 */
export const SettingsPatchSchema = v.partial(v.looseObject(ShowSettingsSchema.entries));

/** What an agent sends to create a site. */
export type CreateSite = v.InferOutput<typeof CreateSiteSchema> & { idempotencyKey: string };

/**
 * What a key that has been used answers with: the site it made, for ten
 * minutes and while nobody has claimed it. Past that the key says nothing: not
 * the site, not its address, not whether anybody has claimed it. Undefined
 * for a key nobody has used.
 */
async function replay(key: string, origin: string): Promise<AgentSiteAnswer | AgentProblem | undefined> {
  const already = await showByCreationKey(key);
  if (!already) return undefined;
  const made = await createdAtOf(already.id);
  const replayable = isHouseAccount(already.ownerId) && already.claimToken !== null;
  if (made && replayable && Date.now() - made.getTime() <= REPLAY_MS) return siteAnswer(already, origin, made);
  return problem(
    'duplicate_request',
    409,
    'That Idempotency-Key has already been used. A retry answers with the same site for ten minutes; after that, send a new random UUID to create another site, and leave out the address you asked for or ask for a different one.'
  );
}

/**
 * Creates a site for the show that was named, or answers with the shows to
 * pick from. Sending the same Idempotency-Key with the same request again
 * within ten minutes answers with the site it already made, so a lost answer
 * never leaves an agent without its token or an allowance spent for nothing.
 */
export async function createAgentSite(
  sent: CreateSite,
  request: Request,
  origin: string
): Promise<AgentSiteAnswer | AgentMatches | AgentProblem> {
  const { show: named, appleId, slug: wanted, idempotencyKey } = sent;
  if (!randomUuid(idempotencyKey.trim())) {
    return problem(
      'bad_request',
      400,
      'Send a random UUID as the Idempotency-Key, such as the one crypto.randomUUID() gives you. Sending the same one again within ten minutes answers with the same site.'
    );
  }
  const key = keyFor(idempotencyKey.trim(), sent);
  const already = await replay(key, origin);
  if (already) return already;

  if (wanted !== undefined) {
    const wrong = slugProblem(wanted);
    if (wrong) return problem('bad_request', 400, `Address: ${wrong}`);
  }

  // Nothing is fetched until the caller has room for a site and for the
  // lookup itself: a pasted address must not make Studio read URLs for free.
  const client = clientOf(request);
  const room = await roomForAnotherSite(client);
  // The same request, tried twice at once, may have made the site with the last of the room.
  if (!room.ok) return (await replay(key, origin)) ?? rateLimited(room);
  const mayLookUp = await canLookUpShow(client);
  if (!mayLookUp.ok) return (await replay(key, origin)) ?? rateLimited(mayLookUp);

  await ensureAccount(HOUSE_ACCOUNT);
  let found;
  try {
    found = await findShow(houseAccount, named, appleId);
  } catch (error) {
    if (error instanceof FeedError) return problem('feed_unreadable', 422, error.message);
    throw error;
  }
  if (!found.ok) return (await replay(key, origin)) ?? rateLimited(found);
  if ('matches' in found) return { matches: found.matches };

  const slug = wanted ?? (await suggestSlug(found.feed.title));
  if (await slugTaken(slug)) {
    // It may be this same request that took it, tried twice at once.
    return (await replay(key, origin)) ?? problem('address_taken', 409, `${slug} is taken. Pick another address.`);
  }

  const stamp: Creation = { key, client, claimToken: newClaimToken() };
  const created = await createShow(houseAccount, slug, found.feed, { creation: stamp });
  if ('ok' in created) {
    // The key may have landed from a retry that raced this one.
    const raced = await replay(key, origin);
    if (raced) return raced;
    if ('cap' in created && created.cap === 'taken') return problem('address_taken', 409, created.message);
    return rateLimited(created);
  }
  await firstPreview(houseAccount, created);
  return siteAnswer(created, origin, new Date());
}

const rateLimited = ({ message, retryAfterSeconds }: { message: string; retryAfterSeconds: number }): AgentProblem => ({
  code: 'rate_limited',
  status: 429,
  message,
  retryAfterSeconds
});

/** The settings an agent may change: everything in the draft, a field at a time. */
export type SettingsPatch = Partial<ShowSettings>;

/**
 * Saves the patch over the site's settings. The merged draft is checked by
 * the same rules the settings page uses (draftProblems), and every address in
 * it must be http or https, so a refusal names the fields that are wrong.
 * The write carries the house account, so nothing lands after a claim.
 */
export async function patchAgentSettings(
  show: Show,
  patch: SettingsPatch,
  origin: string
): Promise<AgentSiteAnswer | AgentProblem> {
  const unknown = Object.keys(patch).filter((field) => !SETTINGS_FIELDS.includes(field));
  if (unknown.length > 0) {
    return {
      code: 'invalid_settings',
      status: 422,
      message: `The settings are ${SETTINGS_FIELDS.join(', ')}.`,
      fields: unknown.map((field) => ({ field, message: 'There is no setting by that name.' }))
    };
  }
  let refused: AgentProblem | undefined;
  const draft = await changeDraft(show.id, show.ownerId, (current) => {
    const next: ShowSettings = { ...current, ...patch };
    refused = refusalOf(next);
    return refused ? undefined : next;
  });
  if (refused) return refused;
  if (!draft) {
    return problem('unauthorized', 401, 'This site has been claimed by its podcaster, so it is no longer yours to edit.');
  }
  return siteAnswer({ ...show, draft }, origin);
}

/** Why this draft can't be saved, if it can't. */
function refusalOf(draft: ShowSettings): AgentProblem | undefined {
  if (sizeOf(draft) > DRAFT_MAX) {
    return problem(
      'invalid_settings',
      422,
      `These settings come to more than ${Math.floor(DRAFT_MAX / 1024)} KB, which is too big to store. Shorten the long ones and send them again.`
    );
  }
  const fields = [...webOnly(draft), ...draftProblems(draft).map(({ field, message }) => ({ field, message }))];
  if (fields.length > 0) {
    return { code: 'invalid_settings', status: 422, message: 'Some settings are not ready to publish.', fields };
  }
}

/** The most a site's settings may come to, stored for a site nobody has paid for. */
export const DRAFT_MAX = 64 * 1024;

const sizeOf = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;

/**
 * Pictures a site links to, which draftProblems leaves to the upload form.
 * An agent sends addresses, and only http(s) ones reach a built site.
 */
function webOnly(draft: ShowSettings): { field: string; message: string }[] {
  const checked = [
    ...draft.people.map((person) => ({ field: `people.${person.id}.photo`, value: person.photo })),
    ...draft.sponsors.map((sponsor) => ({ field: `sponsors.${sponsor.id}.logo`, value: sponsor.logo }))
  ];
  return checked.flatMap(({ field, value }) => {
    const message = value === null ? null : urlProblem(value);
    return message ? [{ field, message }] : [];
  });
}

/** Builds the site's preview again, under the agents' build caps. */
export async function rebuildAgentPreview(show: Show, origin: string): Promise<AgentSiteAnswer | AgentProblem> {
  const started = await startPreview(houseAccount, show);
  if (!started.ok) return rateLimited(started);
  try {
    await deployPreview(show, show.draft, started.reserved);
  } catch (error) {
    if (error instanceof FeedError) return problem('feed_unreadable', 422, error.message);
    console.error(`[agents] preview of ${show.slug} failed`, error);
    return problem('unavailable', 503, 'The preview could not be started. Try again in a minute.');
  }
  return siteAnswer(show, origin);
}
