import { validateStarpodConfig } from 'starpod/config';

import { collectable, forSite } from '../../lib/collections';
import { currentHosts } from '../cast';
import type { FeedEpisode } from '../feed';
import type { ShowSettings } from '../model';
import type { SiteFile } from '../platform/types';
import { castFileOf } from './cast-file';
import { themeCss } from './theme';

// apps/hosted-site, inlined at build time. Paths are relative to it.
const template = Object.entries(
  import.meta.glob(
    [
      '../../../../hosted-site/**/*',
      '!**/node_modules/**',
      '!**/dist/**',
      '!**/.vercel/**',
      '!**/.astro/**'
    ],
    { query: '?raw', import: 'default', eager: true }
  ) as Record<string, string>
).map(([path, data]) => ({ file: path.replace('../../../../hosted-site/', ''), data }));

/**
 * Every file of a show's site: the template, starpod.json, cast.json (each
 * episode's people and sponsors), contact.json and theme.css. Photos and logos stay the
 * URLs storage gave them; the site loads them from there.
 * `url` is where the site is served: its live domain, else
 * `https://<slug>.<SITES_DOMAIN>`. `dashboard` is the origin whose preview
 * iframe may restyle the site, and where the site sends what its contact
 * form is given. `contactToken` (contact-token.ts) says there which show it is.
 */
export function siteFiles(
  show: { url: string; dashboard?: string; contactToken: string },
  settings: ShowSettings,
  episodes: readonly FeedEpisode[]
): SiteFile[] {
  const { theme, analytics, people, sponsors, collections = [], ...rest } = settings;
  // The site's hosts are the show's current ones. Starpod takes a host's
  // photo only as an http(s) URL; without one it shows its default avatar.
  // Links are rendered as hrefs, so only http(s) ones go through: a website
  // imported from the feed is never checked by the settings page.
  const web = (url: string | null | undefined) => (url && /^https?:\/\//i.test(url) ? url : undefined);
  const hosts = currentHosts(people).map(({ name, bio, photo, github, twitter, website }) => ({
    name,
    bio,
    img: web(photo),
    github: web(github),
    twitter: web(twitter),
    website: web(website)
  }));
  const dashboard = show.dashboard ?? 'https://starpod.studio';
  const site = {
    url: show.url,
    dashboard,
    analytics,
    // Every hosted site links back to Starpod.
    config: validateStarpodConfig({ ...rest, ...(collections.length > 0 && { collections: collections.map((c) => forSite(c, collectable(episodes))) }), hosts, credit: true })
  };
  const cast = castFileOf(people, sponsors, episodes);
  return [
    ...template,
    { file: 'starpod.json', data: `${JSON.stringify(site, null, 2)}\n` },
    { file: 'cast.json', data: `${JSON.stringify(cast)}\n` },
    // Not in starpod.json, whose config reaches the browser: this token must not.
    { file: 'contact.json', data: `${JSON.stringify({ url: `${dashboard}/api/site-contact`, token: show.contactToken })}\n` },
    { file: 'theme.css', data: themeCss(theme) }
  ];
}
