import { validateStarpodConfig } from 'starpod/config';

import type { ShowSettings } from '../model';
import type { SiteFile } from '../platform/types';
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
 * Every file of a show's site: the template, starpod.json, theme.css and
 * the host photos (file name to bytes, named as each host's `img`).
 * `url` is where the site is served: its live domain, else
 * `https://<slug>.<SITES_DOMAIN>`. `dashboard` is the origin whose preview
 * iframe may restyle the site.
 */
export function siteFiles(
  show: { url: string; dashboard?: string },
  settings: ShowSettings,
  photos: Record<string, Uint8Array>
): SiteFile[] {
  const { theme, analytics, indexable, ...config } = settings;
  const site = {
    url: show.url,
    dashboard: show.dashboard ?? 'https://starpod.dev',
    analytics,
    indexable,
    config: validateStarpodConfig(config)
  };
  return [
    ...template,
    { file: 'starpod.json', data: `${JSON.stringify(site, null, 2)}\n` },
    { file: 'theme.css', data: themeCss(theme) },
    ...Object.entries(photos).map(([name, data]) => ({ file: `src/img/people/${name}`, data }))
  ];
}
