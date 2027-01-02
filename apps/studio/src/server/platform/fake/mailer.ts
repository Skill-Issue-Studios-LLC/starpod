import type { Mailer } from '../types';
import { readState, updateState } from './state';

export const MAIL_FILE = '.data/mail.json';
/** Previews share a database, so each keeps its own links: one from another preview would open that one. */
const MAIL = process.env.VERCEL_ENV === 'preview' ? `${MAIL_FILE} ${process.env.VERCEL_URL}` : MAIL_FILE;
export const NOTICES_FILE = '.data/notices.json';
export const MESSAGES_FILE = '.data/messages.json';

const keepNotice = (email: string, notice: { id: string }) =>
  updateState<{ id: string }[]>(NOTICES_FILE, [], (notices) =>
    notices.some(({ id }) => id === notice.id) ? notices : [...notices, { email, ...notice }]
  );

/** The latest sign-in link sent to the address. */
export const fakeSignInLink = async (email: string): Promise<string | undefined> =>
  (await readState<Record<string, string>>(MAIL, {}))[email];

/** Logs each email. A link to an address starting with "unsent" fails, as when Resend is down. Keeps the latest link per address in .data/mail.json, every notice in .data/notices.json and every contact form message in .data/messages.json. */
export const fakeMailer: Mailer = {
  async sendSignInLink(email, url) {
    if (email.startsWith('unsent')) throw new Error('The fake mailer is down for this address.');
    console.log(`[fake mailer] sign-in link for ${email}: ${url}`);
    await updateState<Record<string, string>>(MAIL, {}, (mail) => ({
      ...mail,
      [email]: url
    }));
  },
  async sendRebuildFailing(email, notice) {
    console.log(`[fake mailer] ${notice.show} is not updating, for ${email}`);
    await keepNotice(email, notice);
  },
  async sendFeedDown(email, notice) {
    console.log(`[fake mailer] the feed of ${notice.show} can't be read, for ${email}`);
    await keepNotice(email, notice);
  },
  async sendContactMessage(email, message) {
    console.log(`[fake mailer] a message from ${message.replyTo} about ${message.show}, for ${email}`);
    await updateState<{ id: string }[]>(MESSAGES_FILE, [], (messages) =>
      messages.some(({ id }) => id === message.id) ? messages : [...messages, { email, ...message }]
    );
  }
};
