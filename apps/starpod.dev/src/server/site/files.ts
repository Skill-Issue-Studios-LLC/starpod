import { validateStarpodConfig } from 'starpod/config';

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
 * episode's people and sponsors), theme.css and the current hosts' photos
 * (file name to bytes, named as each host's `photo`).
 * `url` is where the site is served: its live domain, else
 * `https://<slug>.<SITES_DOMAIN>`. `dashboard` is the origin whose preview
 * iframe may restyle the site.
 */
export function siteFiles(
  show: { url: string; dashboard?: string },
  settings: ShowSettings,
  photos: Record<string, Uint8Array>,
  episodes: readonly FeedEpisode[]
): SiteFile[] {
  const { theme, analytics, indexable, people, sponsors, ...rest } = settings;
  // The site's hosts are the show's current ones, their photos as files.
  const hosts = currentHosts(people).map(({ name, bio, photo, github, twitter, website }) => ({
    name,
    bio,
    img: photo ?? '',
    ...(github && { github }),
    ...(twitter && { twitter }),
    ...(website && { website })
  }));
  const site = {
    url: show.url,
    dashboard: show.dashboard ?? 'https://starpod.dev',
    analytics,
    indexable,
    config: validateStarpodConfig({ ...rest, hosts })
  };
  const cast = castFileOf(people, sponsors, episodes);
  return [
    ...template,
    { file: 'starpod.json', data: `${JSON.stringify(site, null, 2)}\n` },
    { file: 'cast.json', data: `${JSON.stringify(cast)}\n` },
    { file: 'theme.css', data: themeCss(theme) },
    ...Object.entries(photos).map(([name, data]) => ({ file: `src/img/people/${name}`, data }))
  ];
}
