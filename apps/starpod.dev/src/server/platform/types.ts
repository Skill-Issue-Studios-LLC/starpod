// One interface per external system. ./index.ts picks the real or fake
// implementation of each from the environment; nothing else knows which.

export interface Mailer {
  sendSignInLink(email: string, url: string): Promise<void>;
}

export type Platform = {
  mailer: Mailer;
};
