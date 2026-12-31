// The webhook a show's owner may have contact form messages sent to: what
// address may be one, and whose it is. No server code, so the settings page
// can say "Discord" as the server does.

const LONGEST = 2000;

export type WebhookKind = 'discord' | 'slack' | 'other';

export const WEBHOOK_NAMES: Record<WebhookKind, string> = {
  discord: 'Discord',
  slack: 'Slack',
  other: 'your webhook'
};

export function webhookKind(address: string): WebhookKind {
  const { hostname, pathname } = new URL(address);
  if (/^((ptb|canary)\.)?discord(app)?\.com$/.test(hostname) && /^\/api\/(v\d+\/)?webhooks\//.test(pathname)) return 'discord';
  return hostname === 'hooks.slack.com' ? 'slack' : 'other';
}

type Read = { ok: true; url: string } | { ok: false; problem: string };

/** What the owner typed, as the address to send to. `http` is for the e2e suite's own server. */
export function readWebhook(typed: string, { http = false } = {}): Read {
  const address = typed.trim();
  const url = URL.canParse(address) ? new URL(address) : undefined;
  if (!url || !(url.protocol === 'https:' || (http && url.protocol === 'http:'))) {
    return { ok: false, problem: 'Paste the whole webhook address. It starts with https://.' };
  }
  if (url.username || url.password) return { ok: false, problem: 'Leave the name and password out of the address.' };
  if (url.href.length > LONGEST) return { ok: false, problem: 'This address is too long to be a webhook.' };
  return { ok: true, url: url.href };
}
