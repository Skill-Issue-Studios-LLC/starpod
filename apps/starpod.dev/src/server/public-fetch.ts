// Fetches a URL someone gave us (a feed, its artwork) without letting it
// reach the server's own network: only http(s), only public addresses, every
// redirect checked the same way, and the body capped as it streams.
import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { BlockList, isIP, type LookupFunction } from 'node:net';

import { Agent } from 'undici';

const blocked = new BlockList();
for (const [network, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10], // carrier-grade NAT
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // link-local, cloud metadata
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4]
] as const) {
  blocked.addSubnet(network, prefix, 'ipv4');
}
for (const [network, prefix] of [
  ['::', 127], // unspecified and loopback
  ['fc00::', 7], // unique local
  ['fe80::', 10], // link-local
  ['ff00::', 8]
] as const) {
  blocked.addSubnet(network, prefix, 'ipv6');
}

/** The URL is not http(s), or points at a private or reserved address. */
export class NotPublic extends Error {}

/** The body passed the size cap. */
export class TooLarge extends Error {}

function isBlocked(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  if (mapped) return blocked.check(mapped, 'ipv4');
  return blocked.check(address, isIP(address) === 6 ? 'ipv6' : 'ipv4');
}

/** Throws NotPublic unless the URL is http(s) and, if its host is an IP, a public one. */
export function assertPublic(url: URL): void {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new NotPublic(`${url.protocol} addresses aren't fetched`);
  }
  if (allowPrivate()) return;
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) && isBlocked(host)) {
    throw new NotPublic(`${url.hostname} is not a public address`);
  }
}

// Local dev and the e2e suite serve feeds from 127.0.0.1. Never in
// production: assertProductionEnv refuses it.
export const allowPrivate = () => process.env.FETCH_PRIVATE_ADDRESSES === '1';

/**
 * A host name is resolved once, when the socket connects, and the socket
 * goes to an address only if every address the name has is public. Checking
 * first and letting fetch resolve again would let the name answer
 * differently the second time. TLS still verifies the original host name.
 */
const publicLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, '', 0);
    if (addresses.some((a) => isBlocked(a.address))) {
      return callback(new NotPublic(`${hostname} is not a public address`), '', 0);
    }
    if (options.all) return (callback as (e: null, all: LookupAddress[]) => void)(null, addresses);
    callback(null, addresses[0].address, addresses[0].family);
  });
};

const publicOnly = new Agent({ connect: { lookup: publicLookup } });

const MAX_REDIRECTS = 5;

// Statuses whose Response must have a null body.
const NULL_BODY = new Set([204, 205, 304]);

/**
 * `fetch` for a URL from outside: the response with its whole body read,
 * at most `maxBytes` of it, and its `url` where any redirects ended.
 * `headers` go to `input` alone, not to where it redirects, and the answer
 * from there comes without its validators: they say nothing about `input`.
 * Throws NotPublic for a private destination
 * (redirects included) and TooLarge past the cap; network errors and
 * timeouts throw as fetch's do.
 */
export async function fetchPublic(
  input: string,
  { timeout, maxBytes, headers }: { timeout: number; maxBytes: number; headers?: Record<string, string> }
): Promise<Response> {
  const signal = AbortSignal.timeout(timeout);
  const dispatcher = allowPrivate() ? undefined : publicOnly;
  let url = new URL(input);
  for (let hop = 0; ; hop++) {
    assertPublic(url);
    const response = await fetch(url, { headers, signal, redirect: 'manual', dispatcher } as RequestInit).catch(
      (error: unknown) => {
        throw error instanceof Error && error.cause instanceof NotPublic ? error.cause : error;
      }
    );
    const location = response.headers.get('location');
    if (response.status >= 300 && response.status < 400 && location) {
      await response.body?.cancel();
      if (hop === MAX_REDIRECTS) throw new NotPublic('too many redirects');
      url = new URL(location, url);
      headers = undefined;
      continue;
    }
    const body = await readCapped(response, maxBytes);
    const answered = new Headers(response.headers);
    if (hop > 0) for (const validator of ['etag', 'last-modified']) answered.delete(validator);
    const read = new Response(NULL_BODY.has(response.status) ? null : body, {
      status: response.status,
      statusText: response.statusText,
      headers: answered
    });
    // A Response made here has no address of its own.
    return Object.defineProperty(read, 'url', { value: url.href });
  }
}

/**
 * Posts JSON to a URL from outside and answers with the status alone. The
 * same rules as fetchPublic, but a redirect isn't followed: its status is
 * the answer, since a post that moves could take what it says anywhere.
 */
export async function postPublic(input: string, body: object, { timeout }: { timeout: number }): Promise<number> {
  const url = new URL(input);
  assertPublic(url);
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeout),
    redirect: 'manual',
    dispatcher: allowPrivate() ? undefined : publicOnly
  } as RequestInit).catch((error: unknown) => {
    throw error instanceof Error && error.cause instanceof NotPublic ? error.cause : error;
  });
  await response.body?.cancel();
  return response.status;
}

async function readCapped(response: Response, maxBytes: number): Promise<Uint8Array<ArrayBuffer>> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = response.body?.getReader();
  if (!reader) return new Uint8Array();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      throw new TooLarge(`more than ${maxBytes} bytes`);
    }
    chunks.push(value);
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}
