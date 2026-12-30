import type { Mailer } from '../types';
import { updateJson } from './files';

export const MAIL_FILE = '.data/mail.json';
export const NOTICES_FILE = '.data/notices.json';

const keepNotice = (email: string, notice: { id: string }) =>
  updateJson<{ id: string }[]>(NOTICES_FILE, [], (notices) =>
    notices.some(({ id }) => id === notice.id) ? notices : [...notices, { email, ...notice }]
  );

/** Logs each email. A link to an address starting with "unsent" fails, as when Resend is down. Keeps the latest link per address in .data/mail.json, and every notice in .data/notices.json. */
export const fakeMailer: Mailer = {
  async sendSignInLink(email, url) {
    if (email.startsWith('unsent')) throw new Error('The fake mailer is down for this address.');
    console.log(`[fake mailer] sign-in link for ${email}: ${url}`);
    updateJson<Record<string, string>>(MAIL_FILE, {}, (mail) => ({
      ...mail,
      [email]: url
    }));
  },
  async sendRebuildFailing(email, notice) {
    console.log(`[fake mailer] ${notice.show} is not updating, for ${email}`);
    keepNotice(email, notice);
  },
  async sendFeedDown(email, notice) {
    console.log(`[fake mailer] the feed of ${notice.show} can't be read, for ${email}`);
    keepNotice(email, notice);
  }
};
