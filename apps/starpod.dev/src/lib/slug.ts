// A show's address on starpod.studio: `<slug>.<SITES_DOMAIN>`. Shared by the
// onboarding form, which checks as you type, and the server, which decides.

// Names a visitor would take for Starpod's own pages, or that mail and network
// software gives a meaning. Checked when a show is created, so one that already
// has such an address keeps it.
const RESERVED = new Set([
  // Starpod itself
  'starpod', 'studio', 'starpod-studio', 'admin', 'administrator', 'root', 'system', 'staff', 'official',
  'app', 'api', 'mcp', 'dashboard', 'preview', 'sites', 'www', 'web', 'blog', 'docs', 'help', 'support',
  'contact', 'status', 'pricing', 'legal', 'terms', 'privacy', 'abuse', 'security',
  // Accounts and payment
  'login', 'log-in', 'logout', 'log-out', 'signin', 'sign-in', 'signup', 'sign-up', 'sign-out', 'signout',
  'register', 'auth', 'oauth', 'sso', 'account', 'accounts', 'my-account', 'profile', 'password', 'settings',
  'verify', 'verification', 'claim', 'secure', 'billing', 'payment', 'payments', 'pay', 'checkout',
  'invoice', 'invoices', 'subscribe', 'subscription', 'subscriptions', 'refund', 'refunds', 'polar',
  // Mail and network
  'mail', 'email', 'webmail', 'smtp', 'imap', 'pop3', 'postmaster', 'hostmaster', 'webmaster', 'noreply',
  'no-reply', 'mailer-daemon', 'autoconfig', 'autodiscover', 'wpad', 'localhost', 'ftp', 'ns1', 'ns2',
  'vpn', 'cdn', 'assets', 'static', 'webhook', 'webhooks', 'staging'
]);

export const SLUG_MAX = 40;

/** The address a title suggests: lowercase words joined by hyphens. */
export function slugify(title: string): string {
  return title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/^the\s+/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, SLUG_MAX)
    .replace(/-+$/, '');
}

/** Why a slug cannot be used, or null when it can (availability aside). */
export function slugProblem(slug: string): string | null {
  if (slug.length < 3) return 'Use at least 3 characters.';
  if (slug.length > SLUG_MAX) return `Use at most ${SLUG_MAX} characters.`;
  if (!/^[a-z0-9-]+$/.test(slug)) return 'Use lowercase letters, digits and hyphens only.';
  if (slug.startsWith('-') || slug.endsWith('-')) return 'Start and end with a letter or digit.';
  if (slug.includes('--')) return 'Use one hyphen at a time.';
  if (RESERVED.has(slug)) return 'That address is reserved.';
  return null;
}
