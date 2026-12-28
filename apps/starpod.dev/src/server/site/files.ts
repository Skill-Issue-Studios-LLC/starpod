import { validateStarpodConfig } from 'starpod/config';

import { currentHosts } from '../cast';
import type { FeedEpisode } from '../feed';
import type { PinnedCode } from '../code';
import type { ShowSettings } from '../model';
import type { SiteFile } from '../platform/types';
import { castFileOf } from './cast-file';
import { themeCss } from './theme';

const toFile = ([path, data]: [string, string]) => ({ file: path.replace('../../../../hosted-site/', ''), data });

// apps/hosted-site, inlined at build time. Paths are relative to it.
const template = Object.entries(
  import.meta.glob(
    [
      '../../../../hosted-site/**/*',
      '!**/node_modules/**',
      '!**/dist/**',
      '!**/.vercel/**',
      '!**/.astro/**',
      '!**/site-code/**'
    ],
    { query: '?raw', import: 'default', eager: true }
  ) as Record<string, string>
).map(toFile);

const siteCode = Object.entries(
  import.meta.glob('../../../../hosted-site/site-code/*.mjs', {
    query: '?raw',
    import: 'default',
    eager: true
  }) as Record<string, string>
).map(toFile);

/**
 * The template for a show with code of its own. Its build first lays the
 * commit's `src/` and `public/` over the site (site-code/fetch.mjs). What the
 * code imports is added to package.json, so the host's one install covers
 * it; the template's own versions stay.
 */
function withCode({ repo, sha, dependencies }: PinnedCode): SiteFile[] {
  return [
    ...template.map(({ file, data }) => {
      if (file !== 'package.json') return { file, data };
      const pkg = JSON.parse(data) as { scripts: { build: string }; dependencies: Record<string, string> };
      return {
        file,
        data: `${JSON.stringify(
          {
            ...pkg,
            scripts: { ...pkg.scripts, build: `node site-code/fetch.mjs && ${pkg.scripts.build}` },
            dependencies: { ...dependencies, ...pkg.dependencies }
          },
          null,
          2
        )}\n`
      };
    }),
    ...siteCode,
    { file: 'site-code/commit.json', data: `${JSON.stringify({ repo, sha })}\n` },
    // Vercel installs with npm, which refuses a package whose peer range
    // trails Starpod's Astro; pnpm, which such repos use, only warns.
    { file: '.npmrc', data: 'legacy-peer-deps=true\n' }
  ];
}

/**
 * Every file of a show's site: the template, starpod.json, cast.json (each
 * episode's people and sponsors) and theme.css. Photos and logos stay the
 * URLs storage gave them; the site loads them from there.
 * `url` is where the site is served: its live domain, else
 * `https://<slug>.<SITES_DOMAIN>`. `dashboard` is the origin whose preview
 * iframe may restyle the site. `code` is the show's own, for one that has it.
 */
export function siteFiles(
  show: { url: string; dashboard?: string; code?: PinnedCode },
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
    dashboard: show.dashboard ?? 'https://starpod.dev',
    analytics,
    config: validateStarpodConfig({ ...rest, hosts })
  };
  const cast = castFileOf(people, sponsors, episodes);
  return [
    ...(show.code ? withCode(show.code) : template),
    { file: 'starpod.json', data: `${JSON.stringify(site, null, 2)}\n` },
    { file: 'cast.json', data: `${JSON.stringify(cast)}\n` },
    { file: 'theme.css', data: themeCss(theme) }
  ];
}
