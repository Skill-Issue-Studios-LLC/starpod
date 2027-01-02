# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with
code in this repository.

## What is Starpod?

Starpod is an open-source Astro-based podcast website generator. It creates a
full podcast site from an RSS feed and a `starpod.config.ts` configuration file.
The reference deployment is [whiskey.fm](https://whiskey.fm) (Whiskey Web and
Whatnot podcast).

Write American English everywhere: UI text, docs, comments, identifiers and
test names (color, catalog, center, gray, license, canceled). The whiskey.fm
transcripts in the site's `src/content/transcripts/` are speech and stay as
spoken.

## Commands

- **Dev server:** `pnpm dev` (runs on localhost:4321)
- **Build:** `pnpm build` (runs `astro check` and `astro build`). whiskey.fm
  uses the Vercel adapter, so the integration's `astro:build:done` hook runs
  `packages/starpod/src/vercel-md-negotiation.mjs`, which injects
  `Accept: text/markdown` content-negotiation routes into the Vercel build
  output. A Starpod site picks its own adapter in `astro.config.mjs`; new
  projects default to Node. On every adapter the same hook writes the
  Pagefind index of episodes' show notes to `<build dir>/pagefind/`, from the
  build-only `/_starpod/search-records.json` route, which it then deletes.
  The search palette's "In show notes" results read it
  (`src/components/notes-search.ts`). It also writes
  `<build dir>/transcript-index/`, from the built `/api/palette.json` and
  `/api/cues/*.json`, for the palette's "Said in episodes" results
  (`src/lib/transcript-index.ts` is the format, and
  `src/components/transcript-search.ts` reads it). `astro dev` has neither.
- **Before pushing:** `pnpm check`, what CI's lint job runs: `pnpm lint`, then
  `astro check` for the root and for starpod.dev. Lint does not check types.
- **Lint:** `pnpm lint` (ESLint with caching)
- **Lint fix:** `pnpm lint:fix`
- **All tests:** `pnpm test` (runs unit + e2e concurrently)
- **Unit tests only:** `pnpm test:unit` (Vitest)
- **Single unit test:** `pnpm exec vitest run tests/unit/Island.test.tsx`
- **E2E tests only:** `pnpm test:e2e` (Playwright; builds and serves the
  fixture site in `tests/fixture-site`, see Testing). `E2E_DEV=1` serves it
  with the dev server instead, for iterating.
- **E2E ports:** each checkout has its own default port, so worktrees can run
  the suite at once. A run stops if its port is taken; `E2E_PORT` picks another.
  `E2E_REUSE=1` tests the server already running on the port, whoever's it is.
- **whiskey.fm preview:** a pull request that changes `packages/` gets a
  Vercel preview of the real whiskey.fm site (the `www-starpod` repo) built
  with its packages, linked in a comment
  (`.github/workflows/whiskey-preview.yml`). The repo's own Vercel project
  previews starpod.dev only.
- **Seed remote DB:** `pnpm db:seed`
- **Push schema to DB:** `pnpm db:push`
- **Drizzle Studio:** `pnpm db:studio`

## Architecture

Starpod ships as the `starpod` Astro integration in `packages/starpod/`.
`packages/turso/` is `@starpod/turso`, the Turso cast source. The repo root is the whiskey.fm reference site that consumes it: its config files,
`db/seed.ts` and `db/data/`, and a `src/` holding only the sponsor page,
images and transcripts. Below, `src/...` means `packages/starpod/src/...`
unless it says the site's `src/`.

### One way to do each

| To do this | Use | Held by |
| --- | --- | --- |
| Change what is playing | the `Load` in `src/components/media/engine.ts` | types, `engine-order.test.ts` |
| Say who is on an episode, or what was said, on a page or in markdown | `episodeRecord()` in `src/lib/episode-record.ts` | types, `starpod/owned-parts` |
| Read a feed's XML | `parseFeed()` in `src/lib/feed.ts` (`starpod/feed` for starpod.dev) | `starpod/owned-parts`, `odd-feeds.test.ts` |
| Read one of the site's `/api/*.json` files in the browser | `loadFile()` in `src/components/load-file.ts` | `starpod/owned-parts` |
| Make any other request | `fetch` with `signal: AbortSignal.timeout(ms)`, or a signal that has a deadline | `starpod/fetch-signal`, which sees only that there is a signal |
| Change a starpod.dev build's state | `moveDeployment()` in `apps/starpod.dev/src/server/db/store.ts` | types, `stale-write.test.ts` |
| Run browser tests | `pnpm test:e2e`, which starts its own server | `playwright.config.ts` |

The `starpod/` lint rules are in `eslint-rules/`. `owned-parts.js` lists each
part and the one file that may import it. When a rule stops you, call what its
message names instead.

### Framework Stack

- **Astro 7** with static output (Node 22.23.4 or later). whiskey.fm deploys
  to Vercel; new Starpod sites default to the Node adapter and run on any
  Node host
- **Preact** for interactive components (player, search, contact form)
- **Tailwind CSS v4** via Vite plugin
- **Drizzle ORM** with Turso/libSQL for whiskey.fm's episode guests and
  sponsors, in `@starpod/turso`
- **Valibot** for config validation

### Key Configuration

- `starpod.config.ts` — the one object `starpod()` takes: podcast metadata
  (hosts, platforms, RSS feed URL, description, links) and the site's options
  (`collections`, `cast`, `sponsor`, `components`, `customCss`, `head`).
  `collections` are groups of episodes (`src/utils/collections.ts`), filled
  from the feed by `src/lib/collections.ts`. Uses
  `defineStarpodConfig()` from `src/utils/config.ts` for type safety and
  validation. `starpod()` refuses a second argument.
- `astro.config.mjs` — Astro config. It picks the Vercel adapter when
  `VERCEL` is set and the Node adapter otherwise. The site always chooses
  the adapter; the integration only reads `config.adapter.name` in
  `astro:config:done` and turns on the Vercel-only extras (Speed Insights,
  markdown negotiation, and the Accept-header lines in llms.txt, robots.txt
  and openapi.json) through `vercel` from `virtual:starpod/config`. The Node
  build resizes images with sharp and caches them in
  `node_modules/.astro/assets/`.
- `drizzle.config.ts` — Drizzle Kit config for schema push, migrations, and
  studio, on `@starpod/turso`'s schema.

### Data Flow

Episodes are fetched from the RSS feed at build time via `src/lib/rss.ts`.
Each episode's hosts and guests come from the site's cast source where it
lists the episode, else from the feed's `<podcast:person>` tags, else the
config's `hosts` (`src/lib/people.ts`); its sponsors come from the cast
source alone (`src/lib/sponsors.ts`). The show's own sponsor, on every page,
is the config's `sponsor`, one of the cast's sponsors by id
(`src/lib/show-sponsor.ts`, `src/components/sponsor/`). A cast source
(`src/cast/index.ts`, the `cast` option) names an entrypoint module whose
default export loads a `Cast`; the integration serves it as
`virtual:starpod/cast`, and `src/lib/cast-source.ts` loads it once and
validates it. A cast names each episode by feed id (guid, else audio URL) or
slug, feed id first. `castFile(path)` (`src/cast/file.ts`, from
`starpod/cast`) reads a JSON file; `tursoCast()` (`packages/turso`) reads
Turso. whiskey.fm uses Turso: its guest/sponsor data lives in `db/data/` as
TypeScript files and is seeded via `db/seed.ts`. The schema is in
`packages/turso/src/schema.ts` (Drizzle ORM) with tables: Episode, Person,
HostOrGuest, Sponsor, SponsorForEpisode; `createDb` is in
`packages/turso/src/db.ts`.

### Source Structure

- `src/pages/` — Astro pages and API routes. Dynamic episode pages use
  `[episode].astro`. `[number].astro` sends an episode's number (`/42`, or
  `/Bonus` for the feed's oldest bonus; `src/lib/number-aliases.ts`) on to its slug:
  a script redirect, or on Vercel a real one the build hook adds to the
  output's routes (`src/vercel-number-redirects.mjs`). LLM-friendly `.html.md.ts` endpoints generate markdown
  versions. `openapi.json.ts` publishes an OpenAPI spec for the JSON API.
  `[...notFound].astro` is an on-demand (prerender=false) catch-all that
  returns agent-friendly 404s: JSON errors for `/api/*`, a markdown body for
  `Accept: text/markdown` clients, and the styled 404 page otherwise. Once
  built, it never reads the feed: `src/on-demand.ts` reads what the layout
  needs during the build, and `virtual:starpod/on-demand` bundles it into the
  on-demand pages (the built e2e server runs with the feed's host down to hold
  that). `astro dev` reads the feed for it. API routes return structured JSON
  errors via `src/lib/api-errors.ts`.
- `src/pages/people/[person].astro` and `src/pages/people.astro` — a page for
  everyone the show says something about, and the list of them.
  `src/lib/person-pages.ts` decides who has one and their address. Link a
  person through its `personHrefs()`, which falls back to the archive's
  `/#guest=` filter. Which person a name in the feed or the config is, and
  their id, is decided in `src/lib/identity.ts` alone.
- `src/components/` — Mix of `.astro` (static) and `.tsx` (Preact interactive)
  components. The media player (`src/components/media/`) and search dialog are
  Preact. `src/components/explorer/` is the home page's episode explorer.
- `src/components/state.ts` — Preact signals for shared player state
  (current episode, Watch/Listen preference, speed, playback readouts).
- `src/components/media/engine.ts` — one persistent `<video>` element for the
  whole visit. It plays the episode's HLS video (hls.js outside Safari) or MP3,
  and physically moves between an episode stage's `[data-media-slot]` and the
  persisted dock's `[data-media-dock]`. It mirrors playback state onto
  `<html data-*>` attributes so CSS can react without islands; progress is
  the media clock's `--live-progress`, written on elements that opt in with
  `data-props-for="media-clock"` (`src/components/media/publish.ts`).
- `src/lib/moment.ts` — reads and writes the times in episode links (`?t=`,
  `?end=`). `src/components/media/linked.ts` follows a link's moment from
  waiting to playing to over, and the engine starts and stops by it. Quotes
  from the transcript are `src/components/episode/quote.ts`.
- `src/motion/propflip.ts` and `propflip.css` — the FLIP motion layer, a port
  of PropFLIP: the invert goes to typed custom properties and plays as a CSS
  transition. An interrupted or thrown flight keeps its speed: `spring.ts`
  bakes a spring into `linear()` for it, and `trail.ts` reads a hand's speed.
- `prop-for-that` (a dependency) publishes live values, such as pointer
  position and the media clock, as CSS custom properties.
- Styling: `src/styles/global.css` imports the shared styles in cascade order:
  `tailwind.css`, `anchored-auto-layout`, `motion/propflip.css`, `tilt.css`
  and `search-icon.css` first, then tokens in `tokens.css`, the people
  identity in `people.css`, the app shell in `shell.css`, the episode stage
  in `stage.css` and `worlds.css`, hover/press states in
  `interactions.css`, then the rail, sponsors and player (`rail.css`,
  `sponsor.css`, `player.css`),
  and `forced-colors.css` last.
  Pages import their own: `index.astro` imports `explorer.css`, and the
  episode and standalone pages import `episode.css`. Prefer Tailwind
  utilities for new work; the palette is exposed as Tailwind colors via
  `@theme inline` in `tailwind.css`. The type, leading, measure, blur,
  tracking, weight, shadow and radius scales are Starpod's own (`text-sm`
  is 13px, `font-demibold` is 650, `rounded-card` is `--r-card`) and live in
  `tailwind.css`; use those named steps rather than arbitrary values, and
  `var(--text-sm)` and the like in the stylesheets.
- Video comes from the feed's `<podcast:alternateEnclosure>` (HLS or another
  video type), and people from its `<podcast:person>` tags.
  `/api/cues/[episode].json` serves timed transcript lines for the stage's
  live transcript (`src/lib/cues.ts`).
- `src/lib/` — Core utilities: RSS fetching, image optimization, LLM content
  generation.
- The site's `src/content/transcripts/` — Markdown transcript files named by
  episode number, or by episode slug (which a bonus episode needs). When one is absent, the site falls back to the transcript
  referenced by the feed's `<podcast:transcript>` tag (fetched/parsed in
  `src/lib/transcript.ts`). Both sources are rendered on the server, with
  timestamp chips that seek the player through one delegated handler in the
  `episode/InteractiveTranscript` island: RSS paragraphs via the static
  `episode/Transcript` component, and markdown `[HH:MM:SS]` timestamps via the
  `rehype-transcript-timestamps` plugin (registered by the integration in
  `src/index.ts`). Note: changing that rehype plugin needs a dev server
  restart to take effect, since Astro's content render cache doesn't reload
  it on hot-reload.
- `src/layouts/Layout.astro` — Single shared layout.
- `src/cast/` — the cast source types and schema (`index.ts`, exported as
  `starpod/cast`) and `castFile()`'s loader (`file.ts`). The site's `db/`
  holds whiskey.fm's seed script (`seed.ts`) and static data files
  (`data/`).

### Testing

- **Unit tests** (`tests/unit/`): Vitest + jsdom + @testing-library/preact.
  Setup file at `tests/unit/test-setup.ts`.
- **E2E tests** (`tests/e2e/`): Playwright testing against chromium, firefox,
  and webkit. They run on `tests/fixture-site`, a Starpod site for a made-up
  show, not on whiskey.fm. Its episodes, people and transcripts are defined
  once in `tests/fixture-site/feed/episodes.ts`, which writes the feed, its
  transcripts and the site's markdown transcripts in `src/content/transcripts`
  (`pnpm --filter starpod-fixture-site feed:write`) and which the specs import
  for slugs and titles. Every fixture URL (`*.fixture.example`) is answered
  from `feed/routes.mjs`: in the build by MSW (`feed/msw.mjs`, preloaded with
  `--import`), and in the browser by the `test` in `tests/e2e/fixture.ts`,
  which every spec imports. Any other request fails the build or the test,
  except the build's requests to Google Fonts, which Astro's font resolver
  needs and `feed/msw.mjs` lets through.
  The media is generated silence and color bars (`feed/media.sh`). Its
  guests and sponsors come from `castFile('./cast.json')`, which
  `feed:write` also writes, from `tests/fixture-site/cast/`. The Turso source
  is covered by `tests/unit/turso-cast.test.ts` and CI's whiskey-fm build.

### TypeScript

Strict mode. The root `tsconfig.json` maps `starpod/src/*` to
`packages/starpod/src/*`. JSX is configured for Preact
(`jsxImportSource: "preact"`).

## Environment Variables

- `DISCORD_WEBHOOK` — Used by the contact form API route
  (`src/pages/api/contact.ts`) to post to Discord.
- `ASTRO_DB_REMOTE_URL` — Turso/libSQL database URL (e.g.,
  `libsql://your-db.turso.io`).
- `ASTRO_DB_APP_TOKEN` — Authentication token for Turso database.
- `STANDARD_SITE_DID` — Your ATProto DID for standard.site verification (e.g.,
  `did:plc:abc123`). Find yours at https://bsky.app/settings.
- `STANDARD_SITE_PUBLICATION_RKEY` — The publication record key returned when
  creating a publication via `scripts/create-publication.ts`.
- `ATPROTO_HANDLE` — Your Bluesky handle (e.g., `you.bsky.social`) for
  publishing episodes to ATProto.
- `ATPROTO_APP_PASSWORD` — App password for ATProto API access. Create at
  https://bsky.app/settings/app-passwords.
- `STANDARD_SITE_URL` — Your podcast website URL (e.g., `https://whiskey.fm`)
  used as the publication site when publishing documents.
