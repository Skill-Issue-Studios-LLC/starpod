# Starpod 3.0 plan

Goal: one major release that leaves Starpod with the right seams for the
hosted platform, for hand-installed sites like whiskey.fm, and for cases we
don't have yet, so later needs are additions rather than more breaking
changes.

## What differs between sites

Episodes, pages, player, search and styling are the same everywhere. Only
two things differ:

- **Where each episode's guests and sponsors come from.** whiskey.fm uses
  Turso, hosted sites use `cast.json`, and many shows have only the feed's
  `<podcast:person>` tags.
- **Where images live.** A site can keep files in `src/img/`, and the
  hosted platform keeps URLs in Blob storage.

So 3.0 adds one seam, the cast source. Images become "a filename or a URL"
everywhere, and everything else is plain config.

## Today

- Every page reads the cast through two functions:
  - `peopleBySlug()` in `src/lib/people.ts`;
  - `episodeSponsors()` in `src/lib/sponsors.ts`.
- Both branch internally:
  - use the cast file when `options.cast` is set;
  - otherwise use Turso when `options.database` is set;
  - otherwise use the feed's `<podcast:person>` tags;
  - otherwise use the configured hosts.
- So `@libsql/client` and `drizzle-orm` are hard dependencies of `starpod`, and
  a new source means another branch in core.
- Config is split between `starpod(config, options)`: the show's details
  in one argument, and `database`, `cast`, `components` and `customCss` in
  the other.
- Host photos already render from URLs (`faceOf` takes `https://`). Only
  config validation insists on "a filename inside src/img/people/".
- `rss-to-json` hardcodes its `fast-xml-parser` options, so we pin
  fast-xml-parser 4.5.4. Newer versions cap entity expansion below what real
  feeds use. Sites carry the override too: whiskey.fm, the installer and the
  hosted site.
- The installer writes `starpod: '^0.1.0'` into new sites, which is a bug.

## Design

### One config object (breaking)

Like Starlight, everything goes in the integration call, and a site may
still keep it in `starpod.config.ts` and import it:

```ts
starpod({
  // the show
  blurb, description, hosts, platforms, rssFeed, links,
  // where guests and sponsors come from (omit for the feed alone)
  cast: castFile('./cast.json'),     // or tursoCast() from @starpod/turso
  // the site
  components, customCss, head
})
```

- `defineStarpodConfig` validates the whole object.
- The second argument and `database: true` are removed.
- A two-argument call fails with a message that shows the new shape.

### Cast sources (breaking)

A cast source tells Starpod which module loads the cast, the way an Astro
adapter names its server entrypoint. Functions can't cross from
`astro.config.mjs` into the built pages, but a module path and JSON
options can:

```ts
interface CastSource {
  name: string;                 // for messages: "turso", "cast file"
  entrypoint: string | URL;     // default export: (options) => Promise<Cast>
  options?: JsonValue;
}

interface Cast {
  people: Array<{ id: string; name: string; img: string | null }>;
  appearances: Array<{ episode: string; personId: string; isHost: boolean }>;
  sponsors: Array<{ id: string; name: string; url: string; img: string | null }>;
  sponsorships: Array<{ episode: string; sponsorId: string; url?: string | null }>;
}
```

How the parts fit:

- **`virtual:starpod/cast`** imports the entrypoint. `people.ts` and
  `sponsors.ts` call it once per build and validate the result with the
  existing valibot schema at that boundary. Both functions then hold the
  shared logic once:
  - fall back to the feed's people, then to the configured hosts;
  - match names, so one person has one id and one photo;
  - count each sponsor's episodes.
- **`episode`** is the episode's feed id (its `<guid>`, else the audio URL)
  or its slug. Feed ids are tried first, so retitling an episode keeps its
  people.
  - Turso rows are keyed by slug and keep working.
  - Cast files keep their feed ids.
- **`Cast` is today's `CastFileSchema`** plus `sponsorships[].url`. The
  database already has that per-episode sponsor link; the cast file now
  gets it too.
- **No source means the feed alone.** The feed and hosts fallback is core
  behaviour under any source, not a source of its own.
- **Errors are the source's choice.** The cast file fails the build when it's
  malformed. The Turso source warns and returns an empty cast when the
  database is out of reach, which is today's behaviour.

Sources:

- **`castFile(path)`** is built in, from `starpod/cast`. The path is
  resolved from the project root.
- **`tursoCast()`** is in **`@starpod/turso`**, a new workspace package at
  `packages/turso` that release-plan publishes alongside `starpod`. It
  holds:
  - `src/db/schema.ts` and `createDb` (moved from core, which drops
    `./db` and `./db/schema` from its exports);
  - the two queries from `people.ts` and `sponsors.ts`;
  - `@libsql/client` and `drizzle-orm` as its own dependencies. `starpod`
    becomes a peer dependency.

  whiskey.fm's `db/seed.ts` and `drizzle.config.ts`, and the installer's
  database template, import the schema from `@starpod/turso`.

### Images: a filename or a URL

- A host's `img`:
  - accepts a URL or a filename in `src/img/people/`;
  - becomes optional, because the avatar already covers a missing photo;
  - also accepts `.webp` files.
- Sponsor logos already take either form, after #141.
- People and sponsors keep the field name `img`, which the database columns,
  the cast file and the config already share. Renaming it would mean
  migrating whiskey.fm's tables for no gain.

### `head` (additive)

```ts
head: [
  { tag: 'meta', attrs: { name: 'robots', content: 'noindex' } },
  { tag: 'script', content: '…' }
]
```

This is Starlight's shape. Each entry is added to every page's `<head>`
in `Layout.astro`. The hosted site drops its middleware that rewrites HTML.

### Feed parsing (not breaking)

- Drop `rss-to-json` and parse with `fast-xml-parser` 5 directly.
- Set our own options, including an entity-expansion limit that suits
  podcast feeds. Before choosing the setting, check how v5 exposes the
  limit.
- This removes `axios`, the axios-adapter workaround and the CJS-interop
  workaround in `rss.ts`, along with the override in every site.
- `getAllEpisodes()` keeps its output, which the e2e fixture feed and
  `tests/unit` will check.
- Follow-up, not in 3.0: `feed-media.ts` reads `<podcast:person>`,
  `<podcast:alternateEnclosure>` and the guid with its own scan of the raw
  XML. It could read them from the same parse.

## PRs, in order

Each PR comes from its own worktree off main and stands on its own.

| # | PR | Breaking | Checks |
|---|----|----|----|
| 1 | Parse feeds with fast-xml-parser 5, drop rss-to-json and the overrides | no | unit, e2e fixture site, whiskey.fm build compared before and after |
| 2 | `head` option | no | unit, e2e asserts a head tag |
| 3 | One config object | yes | unit (validation messages), fixture site and whiskey.fm build |
| 4 | Cast sources, `castFile()`, and the `@starpod/turso` package; whiskey.fm moves to it | yes | unit for each source, fixture site on `castFile`, whiskey.fm build with Turso, release-plan `explain-plan` lists both packages |
| 5 | Host `img`: URL or filename, optional, `.webp` | no | unit, e2e with a URL photo |
| 6 | Installer writes the 3.0 shape, the real `starpod` version, `@starpod/turso` when the database is chosen, no overrides | yes, for new sites only | generate a site with and without the database and build both |
| 7 | README upgrade guide from 2.x to 3.0, linked from the release notes | no | review |

Then, after 3.0 ships, the platform branch moves `apps/hosted-site` to the
3.0 shape:

- `castFile('./cast.json')`;
- host photos as Blob URLs, with no copying into `src/img/people/`;
- `head` in place of its middleware;
- no override.

## Before PR 4 publishes

- **The `@starpod` npm scope.** `@starpod/turso` isn't on npm. Someone
  has to own the `starpod` org on npmjs.com, or we pick an unscoped name
  like `starpod-turso`.
- **Trusted publishing.** `publish.yml` publishes through OIDC
  (`id-token: write`, no token). npm configures a trusted publisher per
  package, and the package has to exist first. So `@starpod/turso`'s first
  version must be published by hand, or the workflow needs a token for that
  one release.

## Holding the release

#142 stays open and release-plan keeps it current. Until 3.0 ships,
`apps/hosted-site` can't build against npm, because it already uses
`cast`. Choose one:

- **(a)** Publish a `3.0.0-alpha` from a branch by hand.
- **(b)** Pin hosted-site to a git commit with `pnpm`'s `github:` and
  `path:` support.

(a) is closer to what we'll ship.
