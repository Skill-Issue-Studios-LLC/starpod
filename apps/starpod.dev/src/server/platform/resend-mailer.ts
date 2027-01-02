import { createHash } from 'node:crypto';

import { Resend } from 'resend';

import { CONTACT } from '../../lib/product';
import { StillSending, type Mailer } from './types';

const ATTEMPTS = 3;
const ATTEMPT_MS = 20_000;

/** Network failures, rate limits and Resend's own errors pass; anything else is our mistake. */
const isTransient = (status: number | null) => status === null || status === 429 || status >= 500;

/** A show's title comes from its feed, and a header holds one line. */
const oneLine = (title: string) => title.replace(/\s+/g, ' ').trim();

export function resendMailer(apiKey: string, from: string): Mailer {
  const resend = new Resend(apiKey);

  /** `idempotencyKey` names the message, so a retry after a lost response can't send it twice. */
  async function send(email: { to: string; replyTo?: string; subject: string; text: string }, idempotencyKey: string) {
    // An earlier request has the message: whatever Resend answers after that, it may still arrive.
    let stillSending = false;
    for (let attempt = 1; ; attempt++) {
      const { error, headers } = await resend.emails.send({ from, ...email }, { idempotencyKey, signal: AbortSignal.timeout(ATTEMPT_MS) });
      if (!error) return;
      // Resend took a message under this key, with other words: that one is on its way.
      if (error.name === 'invalid_idempotent_request') return;
      const inFlight = error.name === 'concurrent_idempotent_requests';
      stillSending ||= inFlight;
      if (attempt === ATTEMPTS || !(inFlight || isTransient(error.statusCode))) {
        throw new (stillSending ? StillSending : Error)(`Resend: ${error.message}`);
      }
      const retryAfter = Number(headers?.['retry-after']);
      const waitMs = retryAfter > 0 ? retryAfter * 1000 : 500 * 2 ** (attempt - 1);
      await new Promise((resolve) => setTimeout(resolve, Math.min(waitMs, 5000)));
    }
  }

  return {
    async sendSignInLink(email, url) {
      await send(
        {
          to: email,
          subject: 'Sign in to Starpod',
          text: `Sign in to Starpod:\n\n${url}\n\nThe link works once and expires in 30 minutes. If you did not ask for it, ignore this email.`
        },
        `signin/${createHash('sha256').update(url).digest('hex')}`
      );
    },

    async sendRebuildFailing(email, { id, show, offline, settingsUrl }) {
      await send(
        {
          to: email,
          subject: `${oneLine(show)}: your website ${offline ? 'is still offline' : 'isn’t updating'}`,
          text: [
            offline
              ? `Starpod tried to bring the website for ${show} back online, and the build keeps failing. The site stays offline until a build works.`
              : `Starpod tried to update the website for ${show}, and the build keeps failing. The site stays as it was until a build works, so your newest episodes may be missing from it.`,
            `We keep trying: ${offline ? 'every hour' : 'within the hour when a new episode comes out, and otherwise at least once a day'}. If you changed something just before this started, look it over on your settings page:\n${settingsUrl}`,
            `If you can’t tell what is wrong, write to ${CONTACT} and we will look into it.`
          ].join('\n\n')
        },
        `rebuild-failing/${id}`
      );
    },

    async sendFeedDown(email, { id, stage, show, feedUrl, found, settingsUrl }) {
      const still = stage === 'first' ? '' : 'still ';
      const time = { first: 'a day', again: 'three days', last: 'a week' }[stage];
      await send(
        {
          to: email,
          subject: `${oneLine(show)}: we ${still}can’t read your podcast feed`,
          text: [
            `Starpod ${still}can’t read the feed of ${show}. It has been at least ${time}, and new episodes don’t reach its website. The site stays online as it is.`,
            `This is the feed address we read:\n${feedUrl}${found ? `\n${found}` : ''}`,
            `If your feed has moved, press “Change” next to the feed address on your settings page, then publish:\n${settingsUrl}`,
            `If the address is right, ask your podcast host about it. We try every hour, and the site updates by itself once we can read the feed.`,
            ...(stage === 'last' ? ['This is our last email about this. We keep trying the feed.'] : []),
            `If you can’t tell what is wrong, write to ${CONTACT} and we will look into it.`
          ].join('\n\n')
        },
        `feed-down/${id}`
      );
    },

    async sendContactMessage(email, { id, show, name, replyTo, message, webhookFailed }) {
      await send(
        {
          to: email,
          replyTo,
          subject: `${oneLine(show)}: message from ${name}`,
          // Plain text, and the visitor's words last: nothing below them can pass for ours.
          text: [
            `${name} (${replyTo}) sent you a message through the contact page of ${oneLine(show)}’s website. Reply to this email to write back.`,
            webhookFailed ? 'Your webhook didn’t take this message, so we emailed it. Check it under Contact form in your show’s settings.' : undefined,
            'We didn’t check who they are, so be careful with links. Everything below this line is theirs.',
            '----------',
            message
          ]
            .filter((part) => part !== undefined)
            .join('\n\n')
        },
        `contact/${id}`
      );
    }
  };
}
