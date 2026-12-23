import type { Funding, StarpodConfig } from '../utils/config';
import { isHttpUrl } from '../utils/http-url';

/** What a support link says when nobody worded it. */
const DEFAULT_LABEL = 'Support the show';

/**
 * Where listeners can support the show: the config's `funding`, unless it
 * is false, else the first of the feed's `<podcast:funding>` tags that
 * names a web address.
 */
export function supportLink(
  tags: Array<{ label?: string; url?: unknown }>,
  configured: StarpodConfig['funding']
): Required<Funding> | undefined {
  if (configured === false) {
    return undefined;
  }
  const found =
    configured ??
    tags.find((tag): tag is Funding => typeof tag.url === 'string' && isHttpUrl(tag.url));
  return (
    found && {
      label: found.label?.replace(/\s+/g, ' ').trim() || DEFAULT_LABEL,
      url: new URL(found.url).href
    }
  );
}
