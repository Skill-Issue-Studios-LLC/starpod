import { createHash } from 'node:crypto';

import { Resend } from 'resend';

import type { Mailer } from './types';

const ATTEMPTS = 3;

/** Network failures, rate limits and Resend's own errors pass; anything else is our mistake. */
const isTransient = (status: number | null) => status === null || status === 429 || status >= 500;

export function resendMailer(apiKey: string, from: string): Mailer {
  const resend = new Resend(apiKey);
  return {
    async sendSignInLink(email, url) {
      // One key per link, so a retry after a lost response can't send it twice.
      const idempotencyKey = `signin/${createHash('sha256').update(url).digest('hex')}`;
      for (let attempt = 1; ; attempt++) {
        const { error, headers } = await resend.emails.send(
          {
            from,
            to: email,
            subject: 'Sign in to Starpod',
            text: `Sign in to Starpod:\n\n${url}\n\nThe link works once and expires in 30 minutes. If you did not ask for it, ignore this email.`
          },
          { idempotencyKey }
        );
        if (!error) return;
        if (attempt === ATTEMPTS || !isTransient(error.statusCode)) {
          throw new Error(`Resend: ${error.message}`);
        }
        const retryAfter = Number(headers?.['retry-after']);
        const waitMs = retryAfter > 0 ? retryAfter * 1000 : 500 * 2 ** (attempt - 1);
        await new Promise((resolve) => setTimeout(resolve, Math.min(waitMs, 5000)));
      }
    }
  };
}
