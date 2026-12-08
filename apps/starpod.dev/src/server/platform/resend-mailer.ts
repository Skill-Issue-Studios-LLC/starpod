import { Resend } from 'resend';

import type { Mailer } from './types';

export function resendMailer(apiKey: string, from: string): Mailer {
  const resend = new Resend(apiKey);
  return {
    async sendSignInLink(email, url) {
      const { error } = await resend.emails.send({
        from,
        to: email,
        subject: 'Sign in to Starpod',
        text: `Sign in to Starpod:\n\n${url}\n\nThe link works once and expires in 5 minutes. If you did not ask for it, ignore this email.`
      });
      if (error) {
        throw new Error(`Resend: ${error.message}`);
      }
    }
  };
}
