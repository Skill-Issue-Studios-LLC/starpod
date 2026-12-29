/**
 * Publish podcast episodes to ATProto via standard.site
 *
 * Each episode is published as an individual document record.
 * Supports both incremental publishing (new episodes only) and
 * full backfill (all episodes).
 *
 * Required environment variables:
 *   ATPROTO_HANDLE - Your Bluesky handle (e.g., your-handle.bsky.social)
 *   ATPROTO_APP_PASSWORD - An app password from bsky.app/settings/app-passwords
 *   STANDARD_SITE_URL - Your podcast site URL (e.g., https://whiskey.fm)
 *   STANDARD_SITE_PUBLICATION_RKEY - The publication record key
 *
 * Usage:
 *   pnpm publish:atproto          # publish new episodes only
 *   pnpm publish:atproto:backfill # publish all episodes (backfill)
 */

import { pathToFileURL } from 'node:url';

import { htmlToText } from 'html-to-text';
import {
  array,
  nan,
  number,
  object,
  optional,
  parse,
  pipe,
  string,
  transform,
  union
} from 'valibot';

import {
  StandardSitePublisher,
  type PublishDocumentInput
} from '@bryanguffey/astro-standard-site';

import starpodConfig from '../starpod.config';
import { decodeEntities } from 'starpod/src/lib/entities';
import { episodeSlugs } from 'starpod/src/lib/episode-slugs';
import { parseFeed } from 'starpod/src/lib/feed';
import { fetchFeedXml } from 'starpod/src/lib/rss';
import { reason } from 'starpod/src/utils/reason';
import { reservedPaths } from 'starpod/src/utils/reserved-paths';

const BACKFILL = process.argv.includes('--backfill');
// Set by the GitHub workflow when it has just triggered a site rebuild:
// published documents link to episode pages, so wait for the rebuilt site to
// serve them before publishing.
const WAIT_FOR_SITE = process.env.WAIT_FOR_SITE === 'true';

const PAGE_WAIT_TIMEOUT_MS = 10 * 60 * 1000;
const PAGE_WAIT_INTERVAL_MS = 15 * 1000;
const REQUEST_TIMEOUT_MS = 30 * 1000;

async function waitForPage(url: string) {
  const deadline = Date.now() + PAGE_WAIT_TIMEOUT_MS;

  for (;;) {
    try {
      const response = await fetch(url, {
        method: 'HEAD',
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      });
      if (response.ok) {
        return;
      }
      console.log(`  ⏳ ${url} → ${response.status}, waiting for rebuild...`);
    } catch (err) {
      console.log(`  ⏳ ${url} unreachable, waiting for rebuild... (${err})`);
    }

    if (Date.now() >= deadline) {
      throw new Error(
        `Timed out waiting for ${url} — site rebuild may have failed. ` +
          'Episodes will be retried on the next scheduled run.'
      );
    }

    await new Promise((resolve) => setTimeout(resolve, PAGE_WAIT_INTERVAL_MS));
  }
}

// Only validate the fields this script actually uses — requiring unused
// fields makes publishing break whenever the feed host changes something
// irrelevant (e.g. Flightcast's image enclosures have no `type`).
export const FeedSchema = object({
  items: array(
    object({
      // As the site reads it (src/lib/rss.ts): its page is named after it.
      title: pipe(
        union([string(), number()]),
        transform((title) => decodeEntities(`${title}`))
      ),
      // An episode without a pubDate is dated when it's published; one
      // whose pubDate doesn't parse (NaN) fails alone, below.
      published: optional(union([number(), nan()]), () => Date.now()),
      description: optional(string(), ''),
      content_encoded: optional(string())
    })
  )
});

/** The feed's episodes, each with the path of the page the site has for it. */
export function readEpisodes(xml: string) {
  const feed = parseFeed(xml);
  const { items } = parse(FeedSchema, feed);
  const slugs = episodeSlugs(
    items.map(({ title }, index) => ({ ...feed.items[index]!, title })),
    reservedPaths(starpodConfig.collections)
  );
  return items.flatMap((item, index) => {
    const slug = slugs[index];
    return slug === undefined ? [] : { ...item, path: `/${slug}` };
  });
}

async function main() {
  const identifier = process.env.ATPROTO_HANDLE;
  const password = process.env.ATPROTO_APP_PASSWORD;
  const siteUrl = process.env.STANDARD_SITE_URL;
  const publicationRkey = process.env.STANDARD_SITE_PUBLICATION_RKEY;

  if (!identifier || !password || !siteUrl || !publicationRkey) {
    const missing = Object.entries({
      ATPROTO_HANDLE: identifier,
      ATPROTO_APP_PASSWORD: password,
      STANDARD_SITE_URL: siteUrl,
      STANDARD_SITE_PUBLICATION_RKEY: publicationRkey
    }).flatMap(([name, value]) => (value ? [] : name));
    console.log(
      'ℹ️  No episodes published: standard.site/ATProto is not set up.\n' +
        `   To publish them, set: ${missing.join(', ')}`
    );
    return;
  }

  console.log(
    BACKFILL ? '📚 Backfilling all episodes...' : '🆕 Publishing new episodes...'
  );

  // Fetch episodes from RSS
  const episodes = readEpisodes(await fetchFeedXml(starpodConfig.rssFeed));

  // Initialize publisher
  const publisher = new StandardSitePublisher({
    identifier,
    password
  });

  await publisher.login().catch((error) => {
    throw new Error(
      `Could not log in as ${identifier}, whose handle is looked up at https://public.api.bsky.app: ${reason(error)}.\nCheck ATPROTO_HANDLE, ATPROTO_APP_PASSWORD and your internet connection, then run this again.`,
      { cause: error }
    );
  });
  console.log(`✅ Logged in as ${publisher.getDid()}`);

  // Get existing documents to avoid duplicates
  const existingPaths = new Set<string>();
  let cursor: string | undefined;

  // Paginate through all existing documents (ATProto caps at 100 per request)
  do {
    const agent = publisher.getAtpAgent();
    const response = await agent.com.atproto.repo
      .listRecords({
        repo: publisher.getDid(),
        collection: 'site.standard.document',
        limit: 100,
        cursor
      })
      .catch((error) => {
        throw new Error(
          `Could not read the episodes already published at ${publisher.getPdsUrl()}: ${reason(error)}.\nRun this again in a few minutes.`,
          { cause: error }
        );
      });

    for (const record of response.data.records) {
      const doc = record.value as { path?: string };
      if (doc.path) {
        // Slugs are NFC; a record from before they were may not be.
        existingPaths.add(doc.path.normalize());
      }
    }

    cursor = response.data.cursor;
  } while (cursor);

  // Vercel deploys are atomic, so new pages go live together — but wait on
  // every unpublished page so publishing can't outrun the rebuild regardless
  // of feed ordering or previously failed publishes.
  if (WAIT_FOR_SITE && !BACKFILL) {
    const pendingUrls = episodes
      .filter(({ path }) => !existingPaths.has(path))
      .map(({ path }) => siteUrl.replace(/\/$/, '') + path);
    if (pendingUrls.length > 0) {
      console.log(
        `⏳ Waiting for rebuilt site to serve ${pendingUrls.length} new episode page(s)...`
      );
      await Promise.all(pendingUrls.map((url) => waitForPage(url)));
      console.log('✅ Site rebuild is live.');
    }
  }

  let published = 0;
  let skipped = 0;
  let failed = 0;

  for (const episode of episodes) {
    const { path } = episode;

    if (!BACKFILL && existingPaths.has(path)) {
      skipped++;
      continue;
    }

    const description = htmlToText(episode.description, {
      wordwrap: false
    }).slice(0, 300);

    const textContent = episode.content_encoded
      ? htmlToText(episode.content_encoded, { wordwrap: false })
      : description;

    if (!Number.isFinite(episode.published)) {
      console.error(`  ❌ ${episode.title}: its pubDate doesn't parse`);
      failed++;
      continue;
    }

    const input: PublishDocumentInput = {
      site: siteUrl,
      path,
      title: episode.title,
      description,
      publishedAt: new Date(episode.published).toISOString(),
      textContent,
      tags: ['podcast']
    };

    try {
      const result = await publisher.publishDocument(input);
      console.log(`  ✅ ${episode.title}`);
      console.log(`     → ${result.uri}`);
      published++;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      // Skip duplicates gracefully during backfill
      if (message.includes('already exists') || message.includes('duplicate')) {
        console.log(`  ⏭️  ${episode.title} (already exists)`);
        skipped++;
      } else {
        console.error(`  ❌ ${episode.title}: ${reason(err)} (${publisher.getPdsUrl()})`);
        failed++;
      }
    }
  }

  console.log(
    `\n🎉 Done! Published: ${published}, Skipped: ${skipped}, Failed: ${failed}, Total episodes: ${episodes.length}`
  );

  // Exit nonzero so the workflow doesn't record the feed hash and the failed
  // episodes are retried on the next scheduled run.
  if (failed > 0) {
    throw new Error(
      `${failed} episode(s) failed to publish, for the reasons above. Run this again to retry them.`
    );
  }
}

// Run when executed, not when a test imports the schema.
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((err) => {
    console.error(`❌ ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
