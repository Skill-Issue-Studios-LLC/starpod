import type { Mailer } from '../types';
import { updateJson } from './files';

export const MAIL_FILE = '.data/mail.json';
export const NOTICES_FILE = '.data/notices.json';

/** Logs each email. Keeps the latest link per address in .data/mail.json, and every notice in .data/notices.json. */
export const fakeMailer: Mailer = {
  async sendSignInLink(email, url) {
    console.log(`[fake mailer] sign-in link for ${email}: ${url}`);
    updateJson<Record<string, string>>(MAIL_FILE, {}, (mail) => ({
      ...mail,
      [email]: url
    }));
  },
  async sendRebuildFailing(email, notice) {
    console.log(`[fake mailer] ${notice.show} is not updating, for ${email}: ${notice.message}`);
    updateJson<{ build: string }[]>(NOTICES_FILE, [], (notices) =>
      notices.some(({ build }) => build === notice.build) ? notices : [...notices, { email, ...notice }]
    );
  }
};
