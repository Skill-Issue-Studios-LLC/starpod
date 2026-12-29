/**
 * Create or update the podcast publication record on ATProto
 *
 * Run this once to set up your publication. The returned rkey should be
 * saved as the STANDARD_SITE_PUBLICATION_RKEY environment variable.
 *
 * Required environment variables:
 *   ATPROTO_HANDLE - Your Bluesky handle
 *   ATPROTO_APP_PASSWORD - An app password
 *   STANDARD_SITE_URL - Your podcast site URL
 *
 * Usage:
 *   ATPROTO_HANDLE=you.bsky.social ATPROTO_APP_PASSWORD=xxxx STANDARD_SITE_URL=https://whiskey.fm pnpm tsx scripts/create-publication.ts
 */

import { StandardSitePublisher } from '@bryanguffey/astro-standard-site';
import { reason } from 'starpod/src/utils/reason';
import starpodConfig from '../starpod.config';

async function main() {
  const identifier = process.env.ATPROTO_HANDLE;
  const password = process.env.ATPROTO_APP_PASSWORD;
  const siteUrl = process.env.STANDARD_SITE_URL;

  if (!identifier || !password || !siteUrl) {
    const missing = Object.entries({
      ATPROTO_HANDLE: identifier,
      ATPROTO_APP_PASSWORD: password,
      STANDARD_SITE_URL: siteUrl
    }).flatMap(([name, value]) => (value ? [] : name));
    console.error(
      `❌ Not set: ${missing.join(', ')}. The top of scripts/create-publication.ts says what each one is. Set them, then run this again.`
    );
    process.exit(1);
  }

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

  const result = await publisher
    .publishPublication({
      name: starpodConfig.blurb,
      url: siteUrl,
      description: starpodConfig.description
    })
    .catch((error) => {
      throw new Error(
        `Could not create the publication at ${publisher.getPdsUrl()}: ${reason(error)}.\nCheck that STANDARD_SITE_URL is your site's full address, then run this again.`,
        { cause: error }
      );
    });

  console.log('\n🎉 Publication created!');
  console.log(`AT-URI: ${result.uri}`);
  console.log(`\nSave this as STANDARD_SITE_PUBLICATION_RKEY: ${result.uri.split('/').pop()}`);
  console.log(`Save this as STANDARD_SITE_DID: ${publisher.getDid()}`);
}

main().catch((err) => {
  console.error(`❌ ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
