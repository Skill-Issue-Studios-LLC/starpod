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

/**
 * Providers whose endpoint takes a plain form post. `host` is any of theirs,
 * public signup pages included; `endpoint` is the host and path a form posts
 * to, and `example` how it looks.
 */
const PROVIDERS = [
  {
    name: 'Buttondown',
    host: /(^|\.)buttondown\.(com|email)$/,
    endpoint: /^buttondown\.(com|email)\/api\/emails\/embed-subscribe\/[^/]+\/?$/,
    example: 'https://buttondown.com/api/emails/embed-subscribe/<name>',
    emailField: 'email'
  },
  {
    name: 'Kit',
    host: /(^|\.)((kit|convertkit)\.com|ck\.page)$/,
    endpoint: /^app\.(kit|convertkit)\.com\/forms\/[^/]+\/subscriptions\/?$/,
    example: 'https://app.kit.com/forms/<id>/subscriptions',
    emailField: 'email_address'
  },
  {
    name: 'Mailchimp',
    // Some older embed codes post to list-manage1.com or list-manage2.com.
    host: /(^|\.)(list-manage\d?\.com|mailchi\.mp)$/,
    endpoint: /^[^/]+\.list-manage\d?\.com\/subscribe\/post\/?$/,
    example: 'https://<account>.list-manage.com/subscribe/post?u=…&id=…',
    emailField: 'EMAIL'
  }
];

const providerOf = (url: URL) => PROVIDERS.find(({ host }) => host.test(url.hostname));

/** The endpoint, unescaped: an embed code writes each `&` as `&amp;`. */
const endpoint = (action: string) => new URL(action.replaceAll('&amp;', '&'));

/** What the signup form needs from the config. */
export function newsletterForm({ action, emailField }: Newsletter) {
  const url = endpoint(action);
  const provider = providerOf(url);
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

/**
 * What is wrong with an address on a known provider's host that no form can
 * post to, such as its public signup page; undefined for any other address.
 */
export function notAnEndpoint(action: string): string | undefined {
  if (!URL.canParse(action)) {
    return undefined;
  }
  const url = endpoint(action);
  const provider = providerOf(url);
  return provider && !provider.endpoint.test(url.hostname + url.pathname)
    ? `newsletter.action is not where ${provider.name}'s form posts to. Paste the action of the <form> tag in its HTML embed code, which looks like ${provider.example}`
    : undefined;
}
