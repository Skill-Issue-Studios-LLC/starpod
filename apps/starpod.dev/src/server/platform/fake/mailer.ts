import type { Mailer } from '../types';
import { updateJson } from './files';

export const MAIL_FILE = '.data/mail.json';

/** Logs each link and keeps the latest per address in .data/mail.json. */
export const fakeMailer: Mailer = {
  async sendSignInLink(email, url) {
    console.log(`[fake mailer] sign-in link for ${email}: ${url}`);
    updateJson<Record<string, string>>(MAIL_FILE, {}, (mail) => ({
      ...mail,
      [email]: url
    }));
  }
};
