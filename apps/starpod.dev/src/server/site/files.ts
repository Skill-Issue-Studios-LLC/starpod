import { validateStarpodConfig } from 'starpod/config';

import { currentHosts } from '../cast';
import type { FeedEpisode } from '../feed';
import type { ShowSettings } from '../model';
import type { SiteFile } from '../platform/types';
import { castFileOf } from './cast-file';
import { themeCss } from './theme';

const filesUnder = (root: string, folder: string, modules: Record<string, string>): SiteFile[] =>
  Object.entries(modules).map(([path, data]) => ({ file: folder + path.replace(root, ''), data }));

// apps/hosted-site, inlined at build time. Paths are relative to it.
const template = filesUnder(
  '../../../../hosted-site/',
  '',
  import.meta.glob(
    [
      '../../../../hosted-site/**/*',
      '!**/node_modules/**',
      '!**/dist/**',
      '!**/.vercel/**',
      '!**/.astro/**'
    ],
    { query: '?raw', import: 'default', eager: true }
  )
);

// This repo's starpod, inlined the same way. A site builds on Vercel, where
// `workspace:*` means nothing, so each one carries the package in starpod/
// and the template's package.json installs it from there.
const starpod = filesUnder(
  '../../../../../packages/starpod/',
  'starpod/',
  import.meta.glob(
    [
      '../../../../../packages/starpod/package.json',
      '../../../../../packages/starpod/tsconfig.json',
      '../../../../../packages/starpod/src/**/*',
      '!**/.DS_Store'
    ],
    // exhaustive: a glob skips src/pages/.well-known/ without it.
    { query: '?raw', import: 'default', eager: true, exhaustive: true }
  )
);

/**
 * Every file of a show's site: the template, starpod itself, starpod.json,
 * cast.json (each episode's people and sponsors) and theme.css. Photos and logos stay the
 * URLs storage gave them; the site loads them from there.
 * `url` is where the site is served: its live domain, else
 * `https://<slug>.<SITES_DOMAIN>`. `dashboard` is the origin whose preview
 * iframe may restyle the site.
 */
export function siteFiles(
  show: { url: string; dashboard?: string },
  settings: ShowSettings,
  episodes: readonly FeedEpisode[]
): SiteFile[] {
  const { theme, analytics, people, sponsors, ...rest } = settings;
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
  const site = {
    url: show.url,
    dashboard: show.dashboard ?? 'https://starpod.studio',
    analytics,
    // Every hosted site links back to Starpod.
    config: validateStarpodConfig({ ...rest, hosts, credit: true })
  };
  const cast = castFileOf(people, sponsors, episodes);
  return [
    ...template,
    ...starpod,
    { file: 'starpod.json', data: `${JSON.stringify(site, null, 2)}\n` },
    { file: 'cast.json', data: `${JSON.stringify(cast)}\n` },
    { file: 'theme.css', data: themeCss(theme) }
  ];
}
