import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { resolve as resolvePath } from 'node:path';
import { fileURLToPath } from 'node:url';

import preact from '@astrojs/preact';
import sitemap from '@astrojs/sitemap';
import tailwindcss from '@tailwindcss/vite';
import type {
  AstroConfig,
  AstroIntegration,
  AstroIntegrationLogger
} from 'astro';
import { fontProviders } from 'astro/config';
import * as pagefind from 'pagefind';
import type { Plugin as VitePlugin } from 'vite';

import { castModule } from './cast/module';
import type { PaletteEpisode } from './components/palette-episodes';
import type { TranscriptCue } from './lib/cues';
import { sitemapPage } from './lib/seo';
import { writeShards, type TranscriptManifest } from './lib/transcript-index';
import { withTranscriptTimestamps } from './markdown-processor';
import { readOnDemandData } from './on-demand';
import type { SearchRecord } from './pages/_starpod/search-records.json';
import { limitImageHosts } from './vercel-image-hosts';
import {
  OVERRIDABLE_COMPONENTS,
  validateStarpodConfig,
  type OverridableComponent,
  type StarpodConfig
} from './utils/config';
import { reason } from './utils/reason';
import {
  main as applyVercelMarkdownNegotiation,
  pagesToMarkdownPaths
} from './vercel-md-negotiation.mjs';
import { numberRedirectRoutes } from './vercel-number-redirects.mjs';

/**
 * Built-in components a site may replace via the `components` option. Each
 * maps to the default implementation shipped with the package; call sites
 * import them through `virtual:starpod/components/<Name>` so an override
 * swaps the module everywhere at once.
 */
const COMPONENT_PATHS: Record<OverridableComponent, string> = {
  Breadcrumbs: './components/Breadcrumbs.astro',
  EpisodeList: './components/EpisodeList.astro',
  Hosts: './components/Hosts.astro',
  InfoCard: './components/InfoCard.astro',
  LargePlatforms: './components/LargePlatforms.astro',
  NotFoundContent: './components/NotFoundContent.astro',
  Platforms: './components/Platforms.astro',
  ShowArtwork: './components/ShowArtwork.astro'
};

const VIRTUAL_CONFIG_ID = 'virtual:starpod/config';
const RESOLVED_VIRTUAL_CONFIG_ID = '\0' + VIRTUAL_CONFIG_ID;
const VIRTUAL_CAST_ID = 'virtual:starpod/cast';
const RESOLVED_VIRTUAL_CAST_ID = '\0' + VIRTUAL_CAST_ID;
const VIRTUAL_ON_DEMAND_ID = 'virtual:starpod/on-demand';
const RESOLVED_VIRTUAL_ON_DEMAND_ID = '\0' + VIRTUAL_ON_DEMAND_ID;
const VIRTUAL_USER_CSS_ID = 'virtual:starpod/user-css';
const RESOLVED_VIRTUAL_USER_CSS_ID = '\0' + VIRTUAL_USER_CSS_ID;
const VIRTUAL_COMPONENT_PREFIX = 'virtual:starpod/components/';

/**
 * Serves the virtual modules that connect the consuming site to the package:
 * the validated config (plus feature flags), the cast source, the data for
 * pages rendered on demand, user CSS, and component overrides.
 */
function starpodVitePlugin(
  config: StarpodConfig,
  root: URL,
  onVercel: () => boolean,
  sitePaths: () => Array<string>
): VitePlugin {
  const rootDir = fileURLToPath(root);

  return {
    name: 'starpod',
    resolveId(id) {
      if (id === VIRTUAL_CONFIG_ID) {
        return RESOLVED_VIRTUAL_CONFIG_ID;
      }
      if (id === VIRTUAL_CAST_ID) {
        return RESOLVED_VIRTUAL_CAST_ID;
      }
      if (id === VIRTUAL_ON_DEMAND_ID) {
        return RESOLVED_VIRTUAL_ON_DEMAND_ID;
      }
      if (id === VIRTUAL_USER_CSS_ID) {
        return RESOLVED_VIRTUAL_USER_CSS_ID;
      }
      if (id.startsWith(VIRTUAL_COMPONENT_PREFIX)) {
        const name = id.slice(
          VIRTUAL_COMPONENT_PREFIX.length
        ) as OverridableComponent;
        const defaultPath = COMPONENT_PATHS[name];
        if (!defaultPath) {
          throw new Error(
            `[starpod] Unknown component "${name}". Overridable components: ${OVERRIDABLE_COMPONENTS.join(', ')}`
          );
        }
        const override = config.components?.[name];
        return override
          ? resolvePath(rootDir, override)
          : fileURLToPath(new URL(defaultPath, import.meta.url));
      }
    },
    async load(id) {
      if (id === RESOLVED_VIRTUAL_CONFIG_ID) {
        // The show's details; the options below are served on their own.
        const {
          cast: _cast,
          components: _components,
          customCss: _customCss,
          head,
          ...show
        } = config;
        return [
          `export default ${JSON.stringify(show)};`,
          `export const vercel = ${onVercel()};`,
          `export const sitePaths = ${JSON.stringify(sitePaths())};`,
          `export const head = ${JSON.stringify(head ?? [])};`
        ].join('\n');
      }
      if (id === RESOLVED_VIRTUAL_CAST_ID) {
        // The source's options may hold secrets; the dev server must never
        // hand them to a browser.
        if (this.environment?.config.consumer === 'client') {
          this.error(`${VIRTUAL_CAST_ID} is server-only`);
        }
        return castModule(config.cast, root);
      }
      if (id === RESOLVED_VIRTUAL_ON_DEMAND_ID) {
        // A build bundles the pages rendered on demand in the `ssr`
        // environment, and the static ones in `prerender`.
        const { mode, name } = this.environment;
        const data =
          mode === 'build' && name === 'ssr'
            ? await readOnDemandData(config)
            : null;
        return `export default ${JSON.stringify(data)};`;
      }
      if (id === RESOLVED_VIRTUAL_USER_CSS_ID) {
        const imports = (config.customCss ?? []).map(
          (css) =>
            `import ${JSON.stringify(
              css.startsWith('.') ? resolvePath(rootDir, css) : css
            )};`
        );
        return imports.join('\n') || 'export {};';
      }
    }
  };
}

/**
 * Every route the integration injects, mirroring the file-based routes the
 * pages had when they lived in the consuming site's `src/pages`.
 */
const ROUTES: Array<{ pattern: string; entrypoint: string }> = [
  { pattern: '/', entrypoint: 'index.astro' },
  { pattern: '/index.html.md', entrypoint: 'index.html.md.ts' },
  { pattern: '/contact.html.md', entrypoint: 'contact.html.md.ts' },
  { pattern: '/404', entrypoint: '404.astro' },
  { pattern: '/[...notFound]', entrypoint: '[...notFound].astro' },
  { pattern: '/[episode]', entrypoint: '[episode].astro' },
  { pattern: '/[episode].html.md', entrypoint: '[episode].html.md.ts' },
  { pattern: '/[number]', entrypoint: '[number].astro' },
  { pattern: '/[number].html.md', entrypoint: '[number].html.md.ts' },
  { pattern: '/about', entrypoint: 'about.astro' },
  { pattern: '/about.html.md', entrypoint: 'about.html.md.ts' },
  { pattern: '/contact', entrypoint: 'contact.astro' },
  {
    pattern: '/episodes-index.html.md',
    entrypoint: 'episodes-index.html.md.ts'
  },
  { pattern: '/for-llms', entrypoint: 'for-llms.astro' },
  { pattern: '/for-llms.html.md', entrypoint: 'for-llms.html.md.ts' },
  { pattern: '/llms.txt', entrypoint: 'llms.txt.ts' },
  { pattern: '/llms-full.txt', entrypoint: 'llms-full.txt.ts' },
  { pattern: '/openapi.json', entrypoint: 'openapi.json.ts' },
  { pattern: '/people', entrypoint: 'people.astro' },
  { pattern: '/people.html.md', entrypoint: 'people.html.md.ts' },
  { pattern: '/people/[person]', entrypoint: 'people/[person].astro' },
  {
    pattern: '/people/[person].html.md',
    entrypoint: 'people/[person].html.md.ts'
  },
  { pattern: '/robots.txt', entrypoint: 'robots.txt.ts' },
  { pattern: '/api/contact', entrypoint: 'api/contact.ts' },
  {
    pattern: '/api/episodes/[page].json',
    entrypoint: 'api/episodes/[page].json.ts'
  },
  {
    pattern: '/api/chapters/[episode].json',
    entrypoint: 'api/chapters/[episode].json.ts'
  },
  {
    pattern: '/api/cues/[episode].json',
    entrypoint: 'api/cues/[episode].json.ts'
  },
  {
    pattern: '/api/episodes/search.json',
    entrypoint: 'api/episodes/search.json.ts'
  },
  { pattern: '/api/palette.json', entrypoint: 'api/palette.json.ts' },
  { pattern: '/api/shelf.json', entrypoint: 'api/shelf.json.ts' },
  {
    pattern: '/api/palette-people.json',
    entrypoint: 'api/palette-people.json.ts'
  }
];

// Widths Starpod's own images ask for. Vercel's image CDN serves only the
// widths in the adapter's imagesConfig.sizes and snaps any other request to
// the nearest one (down, on a tie), so a list missing these serves the stage
// art and host photos visibly soft on high-density screens.
const IMAGE_WIDTHS = [160, 320, 480, 640, 960, 1280];

function warnOnVercelImageSizes(
  config: AstroConfig,
  logger: AstroIntegrationLogger,
  onVercel: boolean
) {
  if (!onVercel) {
    return;
  }
  // A service set as { entrypoint } alone, or split into build and runtime
  // targets, may carry no config at all.
  const service = config.image.service;
  const target = 'config' in service ? service : service.build;
  const sizes: unknown = target?.config?.sizes;
  if (!Array.isArray(sizes)) {
    return;
  }
  const missing = IMAGE_WIDTHS.filter((width) => !sizes.includes(width));
  if (missing.length) {
    logger.warn(
      `Vercel's imagesConfig.sizes is missing ${missing.join(', ')}, widths Starpod's images ask for; Vercel serves the nearest listed width instead, so artwork can look soft. Use sizes: [160, 320, 480, 640, 960, 1280, 1920].`
    );
  }
}

// Built by `astro build` only: the episodes the show-notes index is made
// from. The build hook indexes it, then deletes it so it does not ship.
const SEARCH_RECORDS = '_starpod/search-records.json';

// Where @astrojs/node sends `/_image` unless the site says otherwise.
const NODE_IMAGE_ENDPOINT = 'astro/assets/endpoint/node';

/**
 * Write the Pagefind index the search palette's "In show notes" results come
 * from, out of the records route's episodes, to `<dir>/pagefind`. Indexing
 * records rather than pages keeps transcripts, players and navigation out.
 * Throws if Pagefind reports an error: a site whose index silently went
 * missing would only find titles.
 */
async function readSearchRecords(dir: URL): Promise<Array<SearchRecord>> {
  return JSON.parse(await readFile(new URL(SEARCH_RECORDS, dir), 'utf8'));
}

async function writeSearchIndex(
  dir: URL,
  records: Array<SearchRecord>,
  logger: AstroIntegrationLogger
) {
  const check = (step: string, errors: string[]) => {
    if (errors.length) {
      throw new Error(`${step} failed: ${errors.join('; ')}`);
    }
  };
  try {
    const { errors, index } = await pagefind.createIndex();
    check('starting the index', errors);
    if (!index) {
      throw new Error('starting the index gave nothing back');
    }
    for (const { url, slug, title, content } of records) {
      const added = await index.addCustomRecord({
        url,
        content,
        language: 'en',
        meta: { title },
        // So the palette can leave out the episodes it already shows.
        filters: { slug: [slug] }
      });
      check(`adding ${url}`, added.errors);
    }
    const written = await index.writeFiles({
      outputPath: fileURLToPath(new URL('pagefind', dir))
    });
    check('writing the files', written.errors);
  } catch (error) {
    throw new Error(
      `[starpod] Could not build the search of your show notes with Pagefind: ${reason(error)}\nReinstall your dependencies and build again. If it still fails, report it at https://github.com/Skill-Issue-Studios-LLC/starpod/issues.`,
      { cause: error }
    );
  } finally {
    await pagefind.close();
  }
  await removeUnusedPagefindFiles(new URL('pagefind/', dir));
  await rm(new URL('_starpod', dir), { recursive: true, force: true });
  logger.info(`Indexed ${records.length} episodes' show notes for search`);
}

// What writeFiles emits that the palette never loads: Pagefind's own search
// widgets and highlighter, and the wasm for pages with no language (every
// record is 'en').
const UNUSED_PAGEFIND_FILE =
  /^(?:pagefind-(?:ui|component-ui|modular-ui)\.(?:js|css)|pagefind-highlight\.js|wasm\.unknown\.pagefind)$/;

async function removeUnusedPagefindFiles(pagefindDir: URL) {
  for (const name of await readdir(pagefindDir)) {
    if (UNUSED_PAGEFIND_FILE.test(name)) {
      await rm(new URL(name, pagefindDir));
    }
  }
}

/**
 * Write the index the palette's "Said in episodes" results come from, out of
 * the cue files this build wrote, to `<dir>/transcript-index`. Shards are
 * named by their content, so a manifest never reads another build's.
 */
async function writeTranscriptIndex(dir: URL, logger: AstroIntegrationLogger) {
  const read = async (path: string) =>
    JSON.parse(await readFile(new URL(path, dir), 'utf8'));
  const episodes: Array<PaletteEpisode> = await read('api/palette.json');
  const transcripts = await Promise.all(
    episodes.map(async ({ episodeSlug }) => {
      // Astro writes a route's file under its NFC name.
      const path = `api/cues/${episodeSlug.normalize()}.json`;
      return ((await read(path)) as Array<TranscriptCue>).map((cue) => cue.t);
    })
  );
  const out = new URL('transcript-index/', dir);
  await mkdir(out, { recursive: true });
  const manifest: TranscriptManifest = {
    episodes: episodes.map(({ episodeSlug }) => episodeSlug),
    transcribed: transcripts.filter((lines) => lines.length).length,
    shards: await Promise.all(
      writeShards(transcripts).map(
        async ({ first, text }): Promise<[string, string]> => {
          const hash = createHash('sha256').update(text).digest('hex');
          const file = `${hash.slice(0, 10)}.txt`;
          await writeFile(new URL(file, out), text);
          return [first, file];
        }
      )
    )
  };
  await writeFile(new URL('index.json', out), JSON.stringify(manifest));
  logger.info(`Indexed ${manifest.transcribed} transcripts for search`);
}

const MISSING_CONFIG_MESSAGE = `[starpod] Missing podcast config.

Create starpod.config.ts at your project root:

  import { defineStarpodConfig } from 'starpod/config';

  export default defineStarpodConfig({
    blurb: 'A one-line tagline for your show.',
    description: 'A few sentences about your show.',
    hosts: [{ name: 'Your Name', bio: 'A short bio.', img: 'your-name.jpg' }],
    platforms: {},
    rssFeed: 'https://example.com/feed.xml'
  });

Then pass it to the integration in astro.config.mjs:

  import starpodConfig from './starpod.config';

  export default defineConfig({
    integrations: [starpod(starpodConfig)]
  });
`;

/** Starpod 2's second argument, moved into the config: how to write it now. */
function secondArgumentMessage(options: unknown): string {
  const names =
    options && typeof options === 'object' ? Object.keys(options) : [];
  const moved = names.length
    ? names.map((name) => `    ${name}: …,`).join('\n')
    : '    cast: …,\n    head: […],';
  return `[starpod] starpod() takes one config object since Starpod 3.0; the second argument is gone.

Move its options into the config, in starpod.config.ts or in the call:

  starpod({
    ...starpodConfig,
${moved}
  })
`;
}

export default function starpod(
  config?: StarpodConfig,
  // Starpod 2 took options here; caught to say where they went.
  ...removed: Array<never>
): AstroIntegration {
  if (removed.length) {
    throw new Error(secondArgumentMessage(removed[0]));
  }
  if (!config) {
    // `astro add starpod` writes `starpod()` with no arguments; fail with
    // instructions rather than a crash deeper in the build.
    throw new Error(MISSING_CONFIG_MESSAGE);
  }
  // Validated here too so configs that skipped defineStarpodConfig still
  // get checked.
  const starpodConfig = validateStarpodConfig(config);
  let projectRoot: URL;
  // The site picks its adapter in astro.config.mjs; Starpod only reads it.
  // Known once astro:config:done runs, before any module loads.
  let onVercel = false;
  // Known once astro:routes:resolved runs, also before any module loads.
  let sitePaths: Array<string> = [];

  // Starpod calls the sitemap integration's hooks itself instead of adding it
  // through updateConfig(). Integrations added that way run after the Vercel
  // adapter has copied the static files to .vercel/output/static, so the
  // sitemap never got deployed. Starpod's own build:done runs before that copy.
  // Each episode page's publish date, by path, from the build's search
  // records: read in astro:build:done before the sitemap is written.
  const published = new Map<string, string>();
  // Each episode's short path (/42, /Bonus) and the page it redirects to,
  // from the same records.
  const aliases = new Map<string, string>();
  // Known once astro:config:done runs.
  let base = '/';
  const sitemapHooks = sitemap({
    // Episodes by slug only: their short paths redirect.
    filter: (page) => !aliases.has(sitemapPage(page, base).slice(1)),
    serialize: (item) => {
      const lastmod = published.get(sitemapPage(item.url, base));
      return lastmod ? { ...item, lastmod } : item;
    }
  }).hooks as Record<
    string,
    ((options: unknown) => void | Promise<void>) | undefined
  >;

  return {
    name: 'starpod',
    hooks: {
      'astro:config:setup': ({
        command,
        config,
        injectRoute,
        updateConfig
      }) => {
        projectRoot = config.root;

        for (const route of ROUTES) {
          injectRoute({
            pattern: route.pattern,
            entrypoint: new URL(`./pages/${route.entrypoint}`, import.meta.url)
          });
        }
        if (command === 'build') {
          injectRoute({
            pattern: `/${SEARCH_RECORDS}`,
            entrypoint: new URL(`./pages/${SEARCH_RECORDS}.ts`, import.meta.url)
          });
        }

        updateConfig({
          build: {
            inlineStylesheets: 'auto'
          },
          // Astro 7's default, 'jsx', drops the whitespace between inline
          // elements on separate lines, which Starpod's markup relies on.
          compressHTML: true,
          fonts: [
            // Everything you read or operate.
            {
              provider: fontProviders.google(),
              name: 'Familjen Grotesk',
              cssVariable: '--astro-font-familjen',
              formats: ['woff2'],
              styles: ['normal'],
              subsets: ['latin', 'latin-ext'],
              weights: ['400 700']
            },
            // The titles.
            {
              provider: fontProviders.google(),
              name: 'Afacad',
              cssVariable: '--astro-font-afacad',
              formats: ['woff2'],
              styles: ['normal'],
              subsets: ['latin', 'latin-ext'],
              weights: ['400 700']
            },
            // One face per voice in the live transcript. Archivo's width axis
            // lets the live line swell; Young Serif is the second voice.
            {
              provider: fontProviders.google(),
              name: 'Archivo',
              cssVariable: '--astro-font-archivo',
              formats: ['woff2'],
              styles: ['normal'],
              subsets: ['latin', 'latin-ext'],
              weights: ['400 900'],
              options: {
                experimental: { variableAxis: { wdth: [[62, 125]] } }
              }
            },
            {
              provider: fontProviders.google(),
              name: 'Young Serif',
              cssVariable: '--astro-font-young-serif',
              formats: ['woff2'],
              styles: ['normal'],
              subsets: ['latin', 'latin-ext'],
              weights: ['400']
            }
          ],
          // Any host, for the build: its images come from the feed. What a
          // deployed site resizes on request is limited to its own images, by
          // image-endpoint.ts on Node and limitImageHosts() on Vercel.
          image: {
            remotePatterns: [{ protocol: 'https' }, { protocol: 'http' }],
            ...(command === 'build' &&
              config.image?.endpoint?.entrypoint === NODE_IMAGE_ENDPOINT && {
                endpoint: {
                  ...config.image.endpoint,
                  entrypoint: fileURLToPath(
                    new URL('./image-endpoint.ts', import.meta.url)
                  )
                }
              })
          },
          integrations: [
            preact({
              // The preset's default exclude is /node_modules/, which would
              // skip this package's own .tsx components when starpod is
              // installed as a dependency. Exclude everything else but keep
              // starpod's sources in the Preact JSX transform.
              exclude: [/node_modules(?!.*[\\/]starpod[\\/])/]
            })
          ],
          markdown: {
            processor: withTranscriptTimestamps(config.markdown.processor)
          },
          // A link is fetched once it is hovered or tapped, not every one in
          // view on landing. A site's own prefetch setting wins.
          ...(config.prefetch === undefined && {
            prefetch: { prefetchAll: true, defaultStrategy: 'hover' }
          }),
          trailingSlash: 'never',
          vite: {
            build: {
              // Vite 8 minifies CSS with Lightning CSS, which rejects
              // `@container anchored(...)` queries.
              cssMinify: 'esbuild'
            },
            plugins: [
              tailwindcss(),
              starpodVitePlugin(
                starpodConfig,
                config.root,
                () => onVercel,
                () => sitePaths
              )
            ]
          }
        });
      },
      'astro:routes:resolved': (options) => {
        sitePaths = options.routes.flatMap(({ origin, pathname }) =>
          origin === 'project' && pathname ? pathname.slice(1) : []
        );
        return sitemapHooks['astro:routes:resolved']?.(options);
      },
      'astro:config:done': async (options) => {
        const { config, logger } = options;
        await sitemapHooks['astro:config:done']?.(options);
        onVercel = config.adapter?.name === '@astrojs/vercel';
        base = config.base;
        warnOnVercelImageSizes(config, logger, onVercel);
      },
      'astro:build:done': async (options) => {
        const { dir, assets, logger } = options;
        const records = await readSearchRecords(dir);
        for (const record of records) {
          if (record.published !== undefined) {
            published.set(record.url, new Date(record.published).toISOString());
          }
          if (record.alias !== undefined) {
            aliases.set(record.alias, record.url);
          }
        }
        await sitemapHooks['astro:build:done']?.(options);
        // Before the Vercel adapter copies `dir` to .vercel/output/static.
        await writeSearchIndex(dir, records, logger);
        await writeTranscriptIndex(dir, logger);
        if (!onVercel) {
          return;
        }
        // Injects redirects from episode numbers, and `Accept: text/markdown`
        // content-negotiation routes, into the Vercel build output. The
        // adapter runs
        // first in astro:build:done (Astro unshifts it), so config.json exists
        // here — but the static dir is only copied afterwards, so the markdown
        // twin paths are derived from the build's generated assets, not the
        // filesystem.
        const outputBase = fileURLToPath(dir);
        const vercelOutput = fileURLToPath(
          new URL('./.vercel/output', projectRoot)
        );
        const generated = [...assets.values()]
          .flat()
          .map((url) => fileURLToPath(url).slice(outputBase.length));
        applyVercelMarkdownNegotiation(
          vercelOutput,
          pagesToMarkdownPaths(generated),
          numberRedirectRoutes(aliases, base)
        );
        // The pages rendered on demand show the hosts and the sponsor too.
        const { hosts, sponsor } = starpodConfig;
        await limitImageHosts(
          vercelOutput,
          outputBase,
          [...hosts.map(({ img }) => img), sponsor?.photo, sponsor?.cutout].filter(
            (src) => src !== undefined
          ),
          logger
        );
      }
    }
  };
}

export {
  defineStarpodConfig,
  type Host,
  type OverridableComponent,
  type StarpodConfig
} from './utils/config';
