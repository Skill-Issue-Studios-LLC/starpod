// A show's address on starpod.studio: `<slug>.<SITES_DOMAIN>`. Shared by the
// onboarding form, which checks as you type, and the server, which decides.

const RESERVED = new Set([
  'admin',
  'api',
  'app',
  'blog',
  'dashboard',
  'docs',
  'help',
  'mail',
  'preview',
  'sites',
  'starpod',
  'status',
  'support',
  'www'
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
