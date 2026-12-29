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
 *
 * None of this fails a build: a lookup that fails, or a response that is
 * malformed as a whole, warns and leaves every page without the tag, and a
 * malformed record warns and leaves out that record alone.
 */

import {
  array,
  type GenericSchema,
  type InferOutput,
  nullish,
  object,
  optional,
  pipe,
  regex,
  safeParse,
  string,
  summarize,
  transform,
  unknown,
  url
} from 'valibot';

import { reason } from '../utils/reason';

const DOCUMENT_COLLECTION = 'site.standard.document';

const REQUEST_TIMEOUT_MS = 10_000;

/** `fetch`, naming the address when it can't be reached. */
async function get(url: string | URL): Promise<Response> {
  try {
    return await fetch(url, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch (error) {
    throw new Error(`${url} could not be reached (${reason(error)})`, { cause: error });
  }
}

// Only the fields used here are checked, and only the PDS's own entry in full:
// other services in a DID document may have endpoints that aren't strings.
const DidDocumentSchema = object({
  service: optional(
    array(
      object({
        id: optional(unknown()),
        type: optional(unknown()),
        serviceEndpoint: optional(unknown())
      })
    ),
    []
  )
});
const PdsSchema = object({ serviceEndpoint: pipe(string(), url()) });

// Each record is checked on its own, so a malformed one costs only itself.
const RecordPageSchema = object({
  records: array(unknown()),
  cursor: nullish(string())
});
const DocumentRecordSchema = pipe(
  object({
    uri: pipe(
      string(),
      regex(
        /^at:\/\/did:[a-z]+:[^/]+\/[^/]+\/[^/]+$/,
        'Expected at://<did>/<collection>/<rkey>'
      )
    ),
    // The lexicon leaves `path` optional: not every document has a page.
    value: object({ path: nullish(string()) })
  }),
  transform(({ uri, value }) => ({
    path: value.path,
    rkey: uri.slice(uri.lastIndexOf('/') + 1)
  }))
);

function check<Schema extends GenericSchema>(
  schema: Schema,
  input: unknown,
  what: string
): InferOutput<Schema> {
  const result = safeParse(schema, input);
  if (!result.success) {
    throw new Error(`${what} is malformed:\n${summarize(result.issues)}`);
  }
  return result.output;
}

async function readJson(res: Response, what: string): Promise<unknown> {
  try {
    return await res.json();
  } catch (cause) {
    throw new Error(`${what} could not be read as JSON: ${cause}`, { cause });
  }
}

function didDocumentUrl(did: string): string {
  if (did.startsWith('did:plc:')) {
    return `https://plc.directory/${did}`;
  }
  if (did.startsWith('did:web:')) {
    return `https://${did.replace('did:web:', '')}/.well-known/did.json`;
  }
  throw new Error(
    `STANDARD_SITE_DID is "${did}", but it has to start with did:plc: or did:web:`
  );
}

async function resolvePds(did: string): Promise<string> {
  const url = didDocumentUrl(did);
  const res = await get(url);
  if (!res.ok) {
    throw new Error(
      `STANDARD_SITE_DID is "${did}", but looking it up at ${url} answered ${res.status}`
    );
  }

  const what = `The DID document for ${did}`;
  const { service } = check(DidDocumentSchema, await readJson(res, what), what);
  const pds = service.find(
    (s) => s.type === 'AtprotoPersonalDataServer' || s.id === '#atproto_pds'
  );
  if (!pds) {
    throw new Error(
      `STANDARD_SITE_DID is "${did}", but ${url} lists no server that holds its records`
    );
  }
  return check(PdsSchema, pds, `The PDS in the DID document for ${did}`)
    .serviceEndpoint;
}

async function buildDocumentRkeyMap(did: string): Promise<Map<string, string>> {
  const pds = await resolvePds(did);
  const map = new Map<string, string>();
  const cursors = new Set<string>();
  let cursor: string | null | undefined;
  let page = 1;

  do {
    const url = new URL(`${pds}/xrpc/com.atproto.repo.listRecords`);
    url.searchParams.set('repo', did);
    url.searchParams.set('collection', DOCUMENT_COLLECTION);
    url.searchParams.set('limit', '100');
    if (cursor) url.searchParams.set('cursor', cursor);

    const res = await get(url);
    if (!res.ok) {
      throw new Error(
        `${pds} answered ${res.status} when asked for the episodes published by STANDARD_SITE_DID "${did}"`
      );
    }

    const what = `Page ${page} of the document records`;
    const data = check(RecordPageSchema, await readJson(res, what), what);

    for (const [index, record] of data.records.entries()) {
      const result = safeParse(DocumentRecordSchema, record);
      if (!result.success) {
        const uri = (record as { uri?: unknown } | null)?.uri;
        console.warn(
          `[standard.site] Left out a malformed document record, ${
            typeof uri === 'string' ? uri : `records.${index} on page ${page}`
          }, so its page has no verification tag:\n${summarize(result.issues)}`
        );
        continue;
      }
      const { path, rkey } = result.output;
      // Slugs are NFC; a record from before they were may not be.
      if (path) map.set(path.normalize(), rkey);
    }

    cursor = data.cursor;
    if (cursor) {
      // Following it again would never end.
      if (cursors.has(cursor)) {
        throw new Error(`${what} has a cursor that an earlier page had`);
      }
      cursors.add(cursor);
    }
    page++;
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
