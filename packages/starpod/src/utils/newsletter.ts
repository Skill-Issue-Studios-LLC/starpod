export type Newsletter = {
  /**
   * Your newsletter's own signup address: the `action` of the plain HTML
   * form your provider gives you to embed.
   */
  action: string;
  /**
   * The name your provider's form gives its email field. Known for
   * Buttondown, Kit and Mailchimp; needed for any other.
   */
  emailField?: string;
  /**
   * What a subscriber gets, in a sentence.
   */
  blurb?: string;
};

/** Providers whose endpoint takes a plain form post, by its host. */
const PROVIDERS = [
  { name: 'Buttondown', host: /^buttondown\.(com|email)$/, emailField: 'email' },
  { name: 'Kit', host: /^app\.(kit|convertkit)\.com$/, emailField: 'email_address' },
  { name: 'Mailchimp', host: /\.list-manage\.com$/, emailField: 'EMAIL' }
];

/** The endpoint, unescaped: an embed code writes each `&` as `&amp;`. */
const endpoint = (action: string) => new URL(action.replaceAll('&amp;', '&'));

/** What the signup form needs from the config. */
export function newsletterForm({ action, emailField }: Newsletter) {
  const url = endpoint(action);
  const provider = PROVIDERS.find(({ host }) => host.test(url.hostname));
  return {
    action: url.href,
    emailField: emailField ?? provider?.emailField,
    provider: provider?.name ?? url.hostname
  };
}

export const isHttpsUrl = (action: string) =>
  URL.canParse(action) && new URL(action).protocol === 'https:';

export const isBeehiiv = (action: string) =>
  URL.canParse(action) && /(^|\.)beehiiv\.com$/.test(new URL(action).hostname);
