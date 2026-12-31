// A message from the contact form of a show's site, on its way to the show's
// owner: by email, or to the webhook they chose. Nothing of it is stored. The site only passes on what the
// form held, so every check is here, and every answer is worded here for the
// visitor who reads it on the site. None of them may say who the owner is.
import { createHash } from 'node:crypto';

import { waitUntil } from '@vercel/functions';
import { CONTACT_LIMITS } from 'starpod/src/lib/contact.ts';
import * as v from 'valibot';

import { clientAt } from './agents';
import { postToWebhook, WebhookFailed } from './contact-webhook';
import { contactWebhookOf, emailOf, getShow } from './db/store';
import { isHouseAccount } from './house-account';
import { canEmailMessage, canSendMessage, type Refusal } from './limits';
import type { Plan, Show } from './model';
import { canGoLive } from './plan';
import { platform } from './platform';
import { StillSending, type ContactMessage } from './platform/types';

/** For the webhook and the mailer together: less than the site waits for Studio (STUDIO_ANSWERS_MS in apps/hosted-site), with room for a cold start. */
const DELIVERY_ANSWERS_MS = 10_000;

/** What a site sends: the form's fields as typed, and the address its server saw the visitor at. */
export const PassedOnSchema = v.object({
  visitor: v.nullable(v.string()),
  name: v.string(),
  email: v.string(),
  message: v.string()
});
export type PassedOn = v.InferOutput<typeof PassedOnSchema>;

type Fields = Pick<PassedOn, keyof typeof CONTACT_LIMITS>;

export type ContactProblem = { status: number; code: string; message: string; hint?: string; retryAfterSeconds?: number };

// As the starpod package's own form endpoint counts them: line breaks as one character, outer spaces as none.
const text = (typed: string) => typed.replace(/\r\n?/g, '\n').replace(/[^\P{Cc}\n\t]/gu, '').trim();
const line = (typed: string) => text(typed).replace(/\s+/g, ' ');

// The browser's own rule for an email field, plus the dot that a public address has.
const Address = v.pipe(v.string(), v.rfcEmail(), v.regex(/\.[^.@]+$/));

/** The message, cleaned, or what the visitor has to change. */
function read(typed: Fields): Fields | ContactProblem {
  const fields: Fields = { name: line(typed.name), email: line(typed.email), message: text(typed.message) };
  const keys = Object.keys(CONTACT_LIMITS) as (keyof Fields)[];
  const missing = keys.filter((key) => !fields[key]);
  if (missing.length > 0) {
    return {
      status: 400,
      code: 'missing_fields',
      message: `Missing required fields: ${missing.join(', ')}`,
      hint: 'Provide name, email, and message form fields.'
    };
  }
  const tooLong = keys.find((key) => fields[key].length > CONTACT_LIMITS[key]);
  if (tooLong) {
    return {
      status: 400,
      code: 'field_too_long',
      message: `Your ${tooLong} is too long. Keep it to ${CONTACT_LIMITS[tooLong].toLocaleString('en-US')} characters.`
    };
  }
  if (!v.is(Address, fields.email)) {
    return { status: 400, code: 'invalid_email', message: 'Check your email address, so the show can write back to you.' };
  }
  return fields;
}

const isProblem = (value: object): value is ContactProblem => 'status' in value;

/** Previews count, so an owner can try the form first. A site whose plan ended is offline, though its old builds still answer. */
const takesMessages = (plan: Plan) => plan.state === 'trial' || canGoLive(plan);

/** The answer for a site Studio doesn't know too, so it says nothing about a show. */
export const NOT_AVAILABLE: ContactProblem = {
  status: 403,
  code: 'not_available',
  message: 'This form can’t send messages, so trying again won’t help.'
};
const UNCLAIMED: ContactProblem = {
  status: 403,
  code: 'not_available',
  message: 'This site is a preview that nobody has claimed yet, so its form can’t send messages.'
};
const FAILED: ContactProblem = {
  status: 502,
  code: 'delivery_failed',
  message: 'We couldn’t deliver your message. Try again in a few minutes.',
  hint: 'Retry in a few minutes.'
};
const UNCONFIRMED: ContactProblem = {
  status: 504,
  code: 'delivery_unconfirmed',
  message: 'Your message may not have been delivered',
  hint: 'Delivery took too long to confirm. It may still arrive, so wait a few minutes before you send it again.'
};

/** Names the message by what it says and to whom, so one that is emailed again after a lost answer arrives once. */
const idOf = (show: Show, { name, email, message }: Fields) =>
  createHash('sha256').update(JSON.stringify([show.id, show.ownerId, name, email, message])).digest('hex');

const limited = (refusal: Refusal): ContactProblem => ({ status: 429, code: 'rate_limited', ...refusal });

/**
 * Sends the message to the owner's webhook if they have one. Without one, or
 * if it doesn't take the message, emails it, within the caps on emails. A
 * webhook that took it but answered too late means it arrives both ways.
 */
async function deliver(show: Show, owner: string, message: ContactMessage): Promise<ContactProblem | undefined> {
  try {
    const webhook = await contactWebhookOf(show.id, show.ownerId);
    if (webhook) {
      try {
        await postToWebhook(webhook, message);
        return undefined;
      } catch (error) {
        if (!(error instanceof WebhookFailed)) throw error;
        console.error(`[contact] ${show.slug}'s webhook did not take a message, so it goes by email: ${error.message}`);
      }
    }
    const verdict = await canEmailMessage(show.id);
    if (!verdict.ok) return limited(verdict);
    await platform.mailer.sendContactMessage(owner, webhook ? { ...message, webhookFailed: true } : message);
    return undefined;
  } catch (error) {
    if (error instanceof StillSending) return UNCONFIRMED;
    console.error(`[contact] could not pass a message on to the owner of ${show.slug}`, error);
    return FAILED;
  }
}

/** Passes the message on to the owner of the show with this id. Returns why not, if it wasn't sent. */
export async function passOn(showId: string, { visitor, ...typed }: PassedOn): Promise<ContactProblem | undefined> {
  const fields = read(typed);
  if (isProblem(fields)) return fields;

  const show = await getShow(showId);
  if (!show || !takesMessages(show.plan)) return NOT_AVAILABLE;
  if (isHouseAccount(show.ownerId)) return UNCLAIMED;
  const owner = await emailOf(show.ownerId);
  if (!owner) return NOT_AVAILABLE;

  const verdict = await canSendMessage(show.id, clientAt(visitor));
  if (!verdict.ok) return limited(verdict);

  const { email: replyTo, ...said } = fields;
  const sending = deliver(show, owner, { id: idOf(show, fields), show: show.feed.title, replyTo, ...said });
  // The mailer's own retries go on after the visitor has an answer.
  waitUntil(sending);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<ContactProblem>((resolve) => {
    timer = setTimeout(resolve, DELIVERY_ANSWERS_MS, UNCONFIRMED);
  });
  return Promise.race([sending, late]).finally(() => clearTimeout(timer));
}
