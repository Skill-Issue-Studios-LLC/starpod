/** The web addresses the feed, the cast and the config give a person. */

export interface PersonLink {
  href: string;
  label: string;
}

/**
 * A web address as a link labeled by where it goes; undefined for anything
 * else. The address is written as a URL, so it can't end the markdown link it
 * goes in.
 */
export function personLink(href: string | null | undefined): PersonLink | undefined {
  if (!href || !URL.canParse(href)) {
    return undefined;
  }
  const url = new URL(href);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return undefined;
  }
  const site = url.hostname.replace(/^www\./, '');
  const known: Record<string, string> = {
    'github.com': 'GitHub',
    'twitter.com': 'Twitter',
    'x.com': 'Twitter'
  };
  return { href: url.href, label: known[site] ?? site };
}

/**
 * The same address, however it is written: no scheme, www, last slash or
 * case, since a profile's handle is the same one in any case.
 */
export const sameAddress = (href: string) =>
  href.toLowerCase().replace(/^https?:\/\/(?:www\.)?|\/+$/g, '');

/** The web addresses among `hrefs`, each as `sameAddress` writes it. */
export const addressesOf = (hrefs: Array<string | null | undefined>) =>
  new Set(
    hrefs.flatMap((href) => {
      const link = personLink(href);
      return link ? [sameAddress(link.href)] : [];
    })
  );
