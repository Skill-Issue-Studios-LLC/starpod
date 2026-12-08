import { fakeMailer } from './fake/mailer';
import { resendMailer } from './resend-mailer';
import type { Platform } from './types';

const env = process.env;

export const platform: Platform = {
  mailer: env.RESEND_API_KEY
    ? resendMailer(env.RESEND_API_KEY, env.MAIL_FROM ?? 'Starpod <hello@starpod.dev>')
    : fakeMailer
};
