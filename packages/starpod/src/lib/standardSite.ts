/**
 * Build-time helpers for standard.site document verification.
 *
 * Episodes are published to ATProto as `site.standard.document` records by
 * `scripts/publish-episodes.ts`. Each record stores its `path` (matching an
 * episode's slug) but gets a random TID record key, so the only way to emit the
 * per-page `<link rel="site.standard.document">` verification tag is to look up
 * the published records and map their `path` back to their record key.
 *
 * This module resolves the configured DID's PDS, lists its document records
 * (unauthenticated — listRecords is public), and returns a `path -> rkey` map.
 * The result is memoized so the lookup runs once per build despite the page
 * being rendered for many episodes.
 */

import { reason } from '../utils/reason';

const DOCUMENT_COLLECTION = 'site.standard.document';

interface PlcService {
  id?: string;
  type?: string;
  serviceEndpoint?: string;
}

/** `fetch`, naming the address when it can't be reached. */
async function fetchFrom(url: string): Promise<Response> {
  try {
    return await fetch(url);
  } catch (error) {
    throw new Error(`${url} could not be reached (${reason(error)})`, { cause: error });
  }
}

async function resolvePds(did: string): Promise<string> {
  let url: string;
  if (did.startsWith('did:plc:')) {
    url = `https://plc.directory/${did}`;
  } else if (did.startsWith('did:web:')) {
    url = `https://${did.replace('did:web:', '')}/.well-known/did.json`;
  } else {
    throw new Error(
      `STANDARD_SITE_DID is "${did}", but it has to start with did:plc: or did:web:`
    );
  }

  const res = await fetchFrom(url);
  if (!res.ok) {
    throw new Error(
      `STANDARD_SITE_DID is "${did}", but looking it up at ${url} answered ${res.status}`
    );
  }
  const doc = (await res.json()) as { service?: PlcService[] };
  const pds = doc.service?.find(
    (s) => s.type === 'AtprotoPersonalDataServer' || s.id === '#atproto_pds'
  );
  if (!pds?.serviceEndpoint) {
    throw new Error(
      `STANDARD_SITE_DID is "${did}", but ${url} lists no server that holds its records`
    );
  }
  return pds.serviceEndpoint;
}

async function buildDocumentRkeyMap(did: string): Promise<Map<string, string>> {
  const pds = await resolvePds(did);
  const map = new Map<string, string>();
  let cursor: string | undefined;

  do {
    const url = new URL(`${pds}/xrpc/com.atproto.repo.listRecords`);
    url.searchParams.set('repo', did);
    url.searchParams.set('collection', DOCUMENT_COLLECTION);
    url.searchParams.set('limit', '100');
    if (cursor) url.searchParams.set('cursor', cursor);

    const res = await fetchFrom(url.href);
    if (!res.ok) {
      throw new Error(
        `${pds} answered ${res.status} when asked for the episodes published by STANDARD_SITE_DID "${did}"`
      );
    }

    const data = (await res.json()) as {
      records: { uri: string; value: { path?: string } }[];
      cursor?: string;
    };

    for (const record of data.records) {
      const path = record.value.path;
      const rkey = record.uri.split('/').pop();
      // Slugs are NFC; a record from before they were may not be.
      if (path && rkey) map.set(path.normalize(), rkey);
    }

    cursor = data.cursor;
  } while (cursor);

  return map;
}

let cache: Promise<Map<string, string>> | null = null;

/**
 * Returns a `path -> rkey` map of the published standard.site documents for the
 * configured DID, or an empty map if standard.site is not configured (or the
 * lookup fails). Memoized for the lifetime of the build.
 */
export function getDocumentRkeys(): Promise<Map<string, string>> {
  if (cache) return cache;

  const did = import.meta.env.STANDARD_SITE_DID;
  if (!did) {
    cache = Promise.resolve(new Map());
    return cache;
  }

  cache = buildDocumentRkeyMap(did).catch((err) => {
    console.warn(
      `[starpod] Episode pages are built without their standard.site verification links: ${
        err instanceof Error ? err.message : String(err)
      }. Check STANDARD_SITE_DID, then build again, or unset it if you don't publish to standard.site.`
    );
    return new Map<string, string>();
  });

  return cache;
}
