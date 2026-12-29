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
// what is in here.
import { createHmac } from 'node:crypto';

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
  deploymentsOf,
  ensureAccount,
  getShowByClaimToken,
  getShowBySlug,
  saveDraft,
  showByAgentKey,
  createdAtOf,
  type AgentStamp
} from './db/store';
import { FeedError } from './feed';
import { AppleId, findShow } from './find-show';
import { HOUSE_ACCOUNT, isAgentAccount } from './house-account';
import { AGENT_SITE_DAYS, startPreview, type Account } from './limits';
import { ShowSettingsSchema, type Deployment, type Show, type ShowSettings } from './model';
import { createShow, firstPreview, suggestSlug } from './onboarding';
import { deployPreview, refreshDeployment } from './publish';
import { SITES_DOMAIN } from './platform';

/** The house account as the limits know it. Every agent site is created for this one. */
export const houseAccount: Account = { id: HOUSE_ACCOUNT.id, email: HOUSE_ACCOUNT.email };

const DAY_MS = 24 * 60 * 60_000;

/** When an unclaimed agent site is removed, counted from when it was created. */
export const expiresAt = (createdAt: Date) => new Date(createdAt.getTime() + AGENT_SITE_DAYS * DAY_MS);

/**
 * Who is asking, as a keyed hash of the client's address: the only thing
 * stored about it, so a creation can be counted per client without keeping
 * anybody's address. Vercel overwrites the forwarding headers `ipAddress`
 * reads, so a client cannot claim another's address. Off Vercel there is
 * none, and every caller shares one bucket.
 */
export function clientOf(request: Request): string {
  return keyed(`ip\n${ipAddress(request) ?? 'unknown'}`);
}

const keyed = (value: string) =>
  createHmac('sha256', process.env.BETTER_AUTH_SECRET ?? 'starpod-dev')
    .update(value)
    .digest('base64url')
    .slice(0, 32);

/**
 * An Idempotency-Key as it is stored: scoped to the client that sent it, so
 * only the sender's own retry finds the site the key made, and one agent
 * cannot reach another's site by guessing a key.
 */
const keyFor = (client: string, idempotencyKey: string) => keyed(`key\n${client}\n${idempotencyKey}`);

const problem = (code: AgentProblem['code'], status: number, message: string): AgentProblem => ({ code, status, message });

/** The site a claim token names, if an agent made it. A person's own claim link never authenticates an agent. */
export async function agentSiteFor(token: string): Promise<Show | AgentProblem> {
  const show = token ? await getShowByClaimToken(token) : undefined;
  // getShowByClaimToken finds only trial shows, so a site that has been
  // claimed or has subscribed is already gone from here. Owning it is what
  // makes it the agents': a link a signed-in owner put out is not.
  if (!show || !isAgentAccount(show.ownerId)) {
    return problem('unauthorized', 401, 'This site token is not valid. It was claimed, it expired, or it was never ours.');
  }
  return show;
}

/** The newest preview and where it stands, asking the host about one still building. */
async function previewOf(showId: string): Promise<AgentSiteAnswer['preview']> {
  const previews = (await deploymentsOf(showId)).filter((d) => d.target === 'preview');
  const building = previews.find((d) => d.state === 'building');
  if (!building) return stateOf(previews[0]);
  const now = await refreshDeployment(building.id).catch((error: unknown) => {
    console.error('[agents] could not check on a preview', error);
    return building;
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
    return 'Give the podcaster the claim link. They sign in there, the site becomes theirs, and your token stops working.';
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
 * Creates a site for the show that was named, or answers with the shows to
 * pick from. A retry carrying the same Idempotency-Key from the same client
 * answers with the site that key already made, so a lost answer never leaves
 * an agent without its token or an allowance spent for nothing.
 */
export async function createAgentSite(
  { show: named, appleId, slug: wanted, idempotencyKey }: CreateSite,
  request: Request,
  origin: string
): Promise<AgentSiteAnswer | AgentMatches | AgentProblem> {
  if (!idempotencyKey.trim()) {
    return problem('bad_request', 400, 'Send an Idempotency-Key: any id of your own, so a retry finds the same site.');
  }
  const client = clientOf(request);
  const key = keyFor(client, idempotencyKey.trim());
  const already = await showByAgentKey(key);
  if (already) return siteAnswer(already, origin);

  if (wanted !== undefined) {
    const wrong = slugProblem(wanted);
    if (wrong) return problem('bad_request', 400, `Address: ${wrong}`);
  }

  await ensureAccount(HOUSE_ACCOUNT);
  let found;
  try {
    found = await findShow(houseAccount, named, appleId);
  } catch (error) {
    if (error instanceof FeedError) return problem('feed_unreadable', 422, error.message);
    throw error;
  }
  if (!found.ok) return rateLimited(found);
  if ('matches' in found) return { matches: found.matches };

  const slug = wanted ?? (await suggestSlug(found.feed.title));
  if (await getShowBySlug(slug)) return problem('address_taken', 409, `${slug} is taken. Pick another address.`);

  const stamp: AgentStamp = { key, client, claimToken: newClaimToken() };
  const created = await createShow(houseAccount, slug, found.feed, stamp);
  if ('ok' in created) {
    // The key may have landed from a retry that raced this one.
    const raced = await showByAgentKey(key);
    if (raced) return siteAnswer(raced, origin);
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
  const draft: ShowSettings = { ...show.draft, ...patch };
  const fields = [...webOnly(draft), ...draftProblems(draft).map(({ field, message }) => ({ field, message }))];
  if (fields.length > 0) {
    return { code: 'invalid_settings', status: 422, message: 'Some settings are not ready to publish.', fields };
  }
  if (!(await saveDraft(show.id, show.ownerId, draft))) {
    return problem('unauthorized', 401, 'This site has been claimed by its podcaster, so it is no longer yours to edit.');
  }
  return siteAnswer({ ...show, draft }, origin);
}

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
